using System.Globalization;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Reports;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

public class OrderService : IOrderService
{
    private readonly IOrderRepository _orderRepository;
    private readonly IInventoryItemRepository _inventoryRepository;
    private readonly ICustomerRepository _customerRepository;
    private readonly IShopSettingsService _shopSettings;
    private readonly IRepository<LoyaltyTransaction> _loyalty;
    private readonly ICurrentUser _currentUser;
    private readonly IRepository<User> _users;
    private readonly IDiscardedSaleService _discarded;
    private readonly ITenantLock _locks;
    private readonly TimeProvider _clock;
    private readonly TimeZoneInfo _shopTimeZone;
    private readonly IRealtimeNotifier? _notifier;

    public OrderService(
        IOrderRepository orderRepository,
        IInventoryItemRepository inventoryRepository,
        ICustomerRepository customerRepository,
        IShopSettingsService shopSettings,
        IRepository<LoyaltyTransaction> loyalty,
        ICurrentUser currentUser,
        IRepository<User> users,
        IDiscardedSaleService discarded,
        ITenantLock locks,
        TimeProvider clock,
        TimeZoneInfo shopTimeZone,
        IRealtimeNotifier? notifier = null)
    {
        _orderRepository = orderRepository;
        _inventoryRepository = inventoryRepository;
        _customerRepository = customerRepository;
        _shopSettings = shopSettings;
        _loyalty = loyalty;
        _currentUser = currentUser;
        _users = users;
        _discarded = discarded;
        _locks = locks;
        _clock = clock;
        _shopTimeZone = shopTimeZone;
        _notifier = notifier;
    }

    private DateTime UtcNow => _clock.GetUtcNow().UtcDateTime;

    /// <summary>The roles that decide about money are named, so a new role is limited until somebody decides otherwise.</summary>
    private static bool IsManager(UserRole? role) => role is UserRole.Admin or UserRole.Owner;

    public Task<OrderDto> CreateOrderAsync(CreateOrderDto dto, CancellationToken cancellationToken = default) =>
        // Repeated from fresh data when another sale changed the same stock in the meantime, or
        // when the same clientOrderId was being saved by a parallel request (then the retry
        // finds that order and returns it).
        ConcurrencyRetry.RunAsync(
            () => CreateOrderOnceAsync(dto, cancellationToken),
            _orderRepository.DiscardChanges,
            ErrorCodes.SaleBusy,
            "The sale could not be recorded because the items are being sold elsewhere. Please try again.");

    private async Task<OrderDto> CreateOrderOnceAsync(CreateOrderDto dto, CancellationToken cancellationToken)
    {
        // Without the amount the cashier saw, the customer has left and the bill comes from a
        // device's memory (or a backup of it): a manager may be throwing the same bill away now.
        var sentLater = dto.ClientOrderId.HasValue && !dto.ExpectedNetAmount.HasValue;
        await using var held = sentLater
            ? await _locks.AcquireAsync(dto.ClientOrderId!.Value, DiscardedSaleService.LockName, cancellationToken)
            : NoTenantLock.Instance;

        // Idempotency: a retried request must not sell the same cart twice.
        if (dto.ClientOrderId.HasValue)
        {
            var existing = await _orderRepository.GetByClientOrderIdAsync(dto.TenantId, dto.ClientOrderId.Value, cancellationToken);
            if (existing != null)
                return MapToOrderDto(existing);
        }

        // Somebody restored a backup, or a tablet came back from a drawer. The manager who threw
        // the bill away may have entered the sale by hand.
        if (sentLater && await _discarded.FindAsync(dto.TenantId, dto.ClientOrderId!.Value, cancellationToken) is { } discarded)
            throw new ConflictException(ErrorCodes.SaleDiscarded, $"The bill was thrown away by {discarded.DiscardedByName ?? "a former user"} at {discarded.DiscardedAt:u}.",
                ("name", discarded.DiscardedByName ?? "-"),
                ("time", discarded.DiscardedAt));

        // The facts of the sale come from the device only when the sale is over. While the cashier
        // is waiting, every fact is the server's own, whatever else the request says.
        var offline = dto.ExpectedNetAmount.HasValue ? null : dto.Offline;

        Customer? customer = null;
        Guid? missingCustomerId = null;
        if (dto.CustomerId.HasValue)
        {
            customer = await _customerRepository.GetByIdAsync(dto.CustomerId.Value, cancellationToken);
            if (customer?.TenantId != dto.TenantId) customer = null;
            if (offline != null && customer is not { IsActive: true })
            {
                // The bill was paid, so it is recorded; the points have nobody to go to.
                customer = null;
                missingCustomerId = dto.CustomerId;
            }
            else if (customer == null)
                throw new NotFoundException(ErrorCodes.CustomerNotFound, "Customer not found");
        }

        if (dto.DiscountAmount < 0)
            throw new InvalidRequestException(ErrorCodes.BillDiscountNegative, "The bill discount cannot be negative.");

        // Read once per sale and written onto the bill, so a later change of the settings does not
        // alter what this bill says.
        var settings = await _shopSettings.GetEntityAsync(dto.TenantId, cancellationToken);

        // Points used on the bill are a discount like any other, so they come off before tax.
        decimal pointsDiscount = 0;
        if (dto.PointsRedeemed < 0)
            throw new InvalidRequestException(ErrorCodes.PointsNegative, "The points to use cannot be negative.");
        // The balance on a device may be out of date, so the till spends points only while connected.
        if (dto.PointsRedeemed > 0 && offline != null)
            throw new ConflictException(ErrorCodes.PointsOffline, "Points cannot be used on a bill made without a connection.");
        if (dto.PointsRedeemed > 0)
        {
            if (customer == null)
                throw new InvalidRequestException(ErrorCodes.PointsNeedCustomer, "Points can only be used on a bill with a customer.");
            if (settings.PointValueBaht <= 0)
                throw new InvalidRequestException(ErrorCodes.PointsNotAccepted, "This shop does not take points as a discount.");
            // Checked against the balance read in this attempt; a parallel bill spending the same
            // points fails the save and this runs again from the new balance.
            if (dto.PointsRedeemed > customer.LoyaltyPoints)
                throw new ConflictException(ErrorCodes.NotEnoughPoints, $"Not enough points: the balance is {customer.LoyaltyPoints}.", ("balance", customer.LoyaltyPoints));
            pointsDiscount = OrderPricing.Round(dto.PointsRedeemed * settings.PointValueBaht);
        }

        // Who is selling, for the receipt and the sales report. The name is copied onto the
        // bill: renaming or removing the user later does not change old bills. A bill sent later
        // counts for whoever sold it, also when they have left, and for nobody when that is not
        // known: never for whoever happened to send it.
        var sender = await FindUserAsync(dto.TenantId, _currentUser.UserId, cancellationToken);
        var seller = offline == null ? sender : await FindUserAsync(dto.TenantId, offline.SoldByUserId, cancellationToken);

        var now = UtcNow;
        var (soldAt, deviceSoldAt) = offline == null ? (now, null) : OfflineSaleRules.TimeOf(offline.SoldAt?.UtcDateTime, now);
        var order = new Order
        {
            SoldByUserId = seller?.Id,
            SoldByName = seller?.Name,
            ReceivedAt = offline == null ? null : now,
            SentByName = offline == null ? null : sender?.Name,
            DeviceSoldAt = deviceSoldAt,
            MissingCustomerId = missingCustomerId,
            Id = Guid.NewGuid(),
            TenantId = dto.TenantId,
            OrderNumber = GenerateOrderNumber(soldAt),
            CustomerId = customer?.Id,
            Customer = customer,
            ClientOrderId = dto.ClientOrderId,
            DiscountAmount = dto.DiscountAmount,
            PaymentMethod = dto.PaymentMethod,
            // A POS sale is paid at the counter, so the order is complete as soon as it is recorded.
            Status = OrderStatus.Completed,
            CompletedAt = soldAt,
            Notes = dto.Notes,
            CreatedAt = soldAt
        };

        decimal totalAmount = 0;
        decimal goodsAtFullPrice = 0;
        decimal lineDiscounts = 0;
        var orderItems = new List<OrderItem>();
        var newlyLowStock = new Dictionary<Guid, InventoryItem>();

        // The same item may appear on several lines; stock is checked against the running total.
        foreach (var itemDto in dto.Items)
        {
            var inventoryItem = await _inventoryRepository.GetByIdAsync(itemDto.InventoryItemId, cancellationToken);
            if (inventoryItem == null || inventoryItem.TenantId != dto.TenantId)
                throw new NotFoundException(ErrorCodes.ItemNotFound, $"Inventory item {itemDto.InventoryItemId} not found");

            // Only while the cashier can still tell the customer. A bill that was already paid
            // (made offline, sent later) is recorded whatever has happened to the item since.
            if (dto.ExpectedNetAmount.HasValue && !inventoryItem.IsActive)
                throw new ConflictException(ErrorCodes.ItemNotForSale, $"{inventoryItem.Name} is closed for sale.", ("name", inventoryItem.Name));

            // Goods sold offline are gone, whatever the stock on record says: it goes below 0,
            // which tells the shop to count.
            if (offline == null && inventoryItem.Quantity < itemDto.Quantity)
            {
                var available = Math.Max(0, inventoryItem.Quantity);
                throw new ConflictException(ErrorCodes.InsufficientStock, $"Insufficient stock for {inventoryItem.Name} ({available} left)", ("name", inventoryItem.Name), ("available", available));
            }

            // The customer paid the price of that moment. If it is not the price now, both are kept.
            var unitPrice = offline != null && itemDto.UnitPrice is { } sold ? OrderPricing.Round(sold) : inventoryItem.Price;
            if (itemDto.Discount < 0 || itemDto.Discount > unitPrice * itemDto.Quantity)
                throw new InvalidRequestException(ErrorCodes.LineDiscountInvalid, $"The discount on {inventoryItem.Name} must be between 0 and the amount of the line.", ("name", inventoryItem.Name));

            var subtotal = OrderPricing.LineSubtotal(unitPrice, itemDto.Quantity, itemDto.Discount);
            totalAmount += subtotal;
            goodsAtFullPrice += unitPrice * itemDto.Quantity;
            lineDiscounts += itemDto.Discount;

            orderItems.Add(new OrderItem
            {
                Id = Guid.NewGuid(),
                OrderId = order.Id,
                InventoryItemId = itemDto.InventoryItemId,
                InventoryItem = inventoryItem,
                Quantity = itemDto.Quantity,
                UnitPrice = unitPrice,
                ListPrice = unitPrice == inventoryItem.Price ? null : inventoryItem.Price,
                UnitCost = inventoryItem.Cost,
                Discount = itemDto.Discount,
                Subtotal = subtotal,
                CreatedAt = soldAt
            });

            var wasAboveReorderPoint = inventoryItem.Quantity > inventoryItem.MinimumStock;
            var wasNotNegative = inventoryItem.Quantity >= 0;
            inventoryItem.Quantity -= itemDto.Quantity;
            inventoryItem.UpdatedAt = now;
            await _inventoryRepository.UpdateAsync(inventoryItem, cancellationToken);

            // Alert once, at the moment the item crosses its reorder point, not on every later sale.
            // And once more when it falls below 0, which means that somebody has to count.
            // (Keyed by item, so an item on several lines of one sale is still announced once.)
            if ((wasAboveReorderPoint && inventoryItem.Quantity <= inventoryItem.MinimumStock) || (wasNotNegative && inventoryItem.Quantity < 0))
                newlyLowStock[inventoryItem.Id] = inventoryItem;
        }

        if (order.DiscountAmount > totalAmount)
            throw new InvalidRequestException(ErrorCodes.BillDiscountTooLarge, "The bill discount cannot be more than the total of the items.");
        // A bill paid entirely with points would be goods given away, which is taxed differently.
        if (pointsDiscount > 0 && pointsDiscount >= totalAmount - order.DiscountAmount)
            throw new InvalidRequestException(ErrorCodes.PointsLeaveNothing, "The points must leave something to pay. Use fewer points.");

        // What a cashier may take off. A bill that was paid already is recorded all the same, with
        // the limit noted on it for the owner to look at.
        var givenAway = lineDiscounts + order.DiscountAmount;
        var limit = settings.CashierMaxDiscountPercent;
        if (limit < ShopSettings.NoDiscountLimit && givenAway > OrderPricing.MaxDiscount(goodsAtFullPrice, limit))
        {
            if (offline != null)
                order.OverDiscountLimitPercent = IsManager(seller?.Role) ? null : limit;
            else if (!IsManager(_currentUser.Role))
            {
                var max = OrderPricing.MaxDiscount(goodsAtFullPrice, limit);
                throw new ConflictException(ErrorCodes.DiscountOverLimit, $"The discounts of {givenAway} are over the limit of {limit}% ({max}).",
                    ("discount", givenAway), ("percent", limit), ("max", max));
            }
        }

        // Discounts come off before tax, and the tax is worked out once for the whole bill.
        var (vatMode, vatRatePercent) = offline == null
            ? (settings.VatMode, settings.VatRatePercent)
            : OfflineSaleRules.VatOf(
                new OfflineVat(offline.VatMode, offline.VatRatePercent, offline.NetAmount), settings.VatMode, settings.VatRatePercent,
                shopSettingsAreNewer: (settings.UpdatedAt ?? settings.CreatedAt) > soldAt, totalAmount, order.DiscountAmount);
        var amounts = OrderPricing.Calculate(totalAmount, order.DiscountAmount + pointsDiscount, vatMode, vatRatePercent);
        // Another amount than the customer paid is no reason to lose a paid bill; it is shown to the managers.
        if (offline?.NetAmount is { } paid && OrderPricing.Round(paid) != amounts.NetAmount)
            order.TillNetAmount = OrderPricing.Round(paid);
        // The customer was told another amount: nothing has been saved yet, and nothing will be.
        // A repeated request never gets here; it was answered with the saved bill above.
        if (dto.ExpectedNetAmount is { } expected && OrderPricing.Round(expected) != amounts.NetAmount)
            throw new ConflictException(ErrorCodes.SaleTotalChanged, $"The bill now comes to {amounts.NetAmount}, not {expected}.",
                ("expected", expected),
                ("netAmount", amounts.NetAmount),
                ("totalAmount", amounts.ItemsTotal),
                ("discountAmount", order.DiscountAmount),
                ("pointsDiscount", pointsDiscount),
                ("taxAmount", amounts.TaxAmount));

        order.PointsRedeemed = dto.PointsRedeemed;
        order.PointsDiscount = pointsDiscount;
        order.TotalAmount = amounts.ItemsTotal;
        order.TaxAmount = amounts.TaxAmount;
        order.NetAmount = amounts.NetAmount;
        order.VatMode = vatMode;
        order.VatRatePercent = vatMode == VatMode.None ? 0 : vatRatePercent;
        order.OrderItems = orderItems;

        // Points are for a known customer only, on what they actually pay, in the same save as the
        // bill: a retried request finds the bill and does not earn twice.
        if (customer != null)
        {
            if (order.PointsRedeemed > 0)
                await MovePointsAsync(customer, order, LoyaltyTransactionType.Redeemed, order.PointsRedeemed, now, cancellationToken);

            order.PointsEarned = OrderPricing.PointsFor(order.NetAmount, settings.BahtPerPoint);
            if (order.PointsEarned > 0)
                await MovePointsAsync(customer, order, LoyaltyTransactionType.Earned, order.PointsEarned, now, cancellationToken);
        }

        // The order, its items and the stock changes are saved together in one transaction.
        await _orderRepository.AddAsync(order, cancellationToken);
        await _orderRepository.SaveChangesAsync(cancellationToken);
        await held.CommitAsync(cancellationToken);

        // Only after the sale is safely stored. The request's cancellation token is not passed
        // on: the sale has happened, so the people watching should hear about it regardless.
        if (_notifier != null)
        {
            await _notifier.OrderCreatedAsync(order.TenantId, new OrderCreatedEvent(order.Id, order.OrderNumber, order.NetAmount), CancellationToken.None);
            foreach (var item in newlyLowStock.Values)
                await _notifier.LowStockAsync(order.TenantId, new LowStockEvent(item.Id, item.Name, item.Quantity, item.MinimumStock), CancellationToken.None);
        }

        return MapToOrderDto(order);
    }

    /// <summary>A user of the shop, inactive ones included; null when there is no such user here.</summary>
    private async Task<User?> FindUserAsync(Guid tenantId, Guid? userId, CancellationToken cancellationToken)
    {
        if (userId is not { } id) return null;
        var user = await _users.GetByIdAsync(id, cancellationToken);
        return user?.TenantId == tenantId ? user : null;
    }

    public async Task<OwnSalesDto> GetOwnSalesAsync(Guid tenantId, Guid userId, CancellationToken cancellationToken = default)
    {
        if (!IsManager(_currentUser.Role) && !(await _shopSettings.GetEntityAsync(tenantId, cancellationToken)).CashierSeesOwnSales)
            throw new ForbiddenException(ErrorCodes.OwnSalesHidden, "The owner of the shop has switched this off.");

        // Today as the shop sees it.
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(UtcNow, _shopTimeZone));
        var fromUtc = TimeZoneInfo.ConvertTimeToUtc(today.ToDateTime(TimeOnly.MinValue), _shopTimeZone);
        var toUtc = TimeZoneInfo.ConvertTimeToUtc(today.AddDays(1).ToDateTime(TimeOnly.MinValue), _shopTimeZone);
        var bills = await _orderRepository.SoldByAsync(tenantId, userId, fromUtc, toUtc, cancellationToken);

        var completed = bills.Where(b => b.Status == OrderStatus.Completed).ToList();
        return new OwnSalesDto
        {
            Date = today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            OrderCount = completed.Count,
            NetSales = completed.Sum(b => b.NetAmount),
            CancelledCount = bills.Count(b => b.Status == OrderStatus.Cancelled),
            ByPaymentMethod = completed
                .GroupBy(b => b.PaymentMethod)
                .Select(g => new SalesByPaymentMethodDto { PaymentMethod = g.Key, OrderCount = g.Count(), NetSales = g.Sum(b => b.NetAmount) })
                .OrderByDescending(p => p.NetSales).ThenBy(p => p.PaymentMethod)
                .ToList(),
            Orders = bills
                .Take(OwnBillsShown)
                .Select(b => new OwnBillDto { Id = b.Id, OrderNumber = b.OrderNumber, CreatedAt = b.CreatedAt, PaymentMethod = b.PaymentMethod, NetAmount = b.NetAmount, Status = b.Status })
                .ToList()
        };
    }

    private const int OwnBillsShown = 100;

    public async Task<OrderDto?> GetOrderByIdAsync(Guid id, CancellationToken cancellationToken = default)
    {
        var order = await _orderRepository.GetOrderWithItemsAsync(id, cancellationToken);
        return order == null ? null : MapToOrderDto(order);
    }

    public Task<IEnumerable<OrderDto>> GetOrdersByTenantIdAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        SearchOrdersAsync(tenantId, null, null, null, cancellationToken);

    public async Task<IEnumerable<OrderDto>> SearchOrdersAsync(Guid tenantId, DateTime? fromUtc, DateTime? toUtc, OrderStatus? status, CancellationToken cancellationToken = default)
    {
        var orders = await _orderRepository.SearchAsync(tenantId, fromUtc, toUtc, status, cancellationToken);
        return orders.Select(MapToOrderDto).ToList();
    }

    public async Task<OrderPageDto> SearchOrdersPageAsync(Guid tenantId, DateTime? fromUtc, DateTime? toUtc, OrderStatus? status, SortSpec? sort, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        var request = PageRequest.Normalize(page, pageSize);
        var result = await _orderRepository.SearchPageAsync(tenantId, fromUtc, toUtc, status, sort, request.Skip, request.PageSize, cancellationToken);
        return new OrderPageDto
        {
            Items = result.Items.Select(MapToOrderDto).ToList(),
            Total = result.Total,
            Page = request.Page,
            PageSize = request.PageSize,
            CompletedCount = result.CompletedCount,
            CompletedTotal = result.CompletedTotal
        };
    }

    public Task<bool> CancelOrderAsync(Guid id, string? reason, CancellationToken cancellationToken = default) =>
        // Returning stock competes with sales of the same items, so it retries the same way.
        ConcurrencyRetry.RunAsync(
            () => CancelOrderOnceAsync(id, string.IsNullOrWhiteSpace(reason) ? null : reason.Trim(), cancellationToken),
            _orderRepository.DiscardChanges,
            ErrorCodes.CancelBusy,
            "The order could not be cancelled because its items are being sold right now. Please try again.");

    private async Task<bool> CancelOrderOnceAsync(Guid id, string? reason, CancellationToken cancellationToken)
    {
        var order = await _orderRepository.GetOrderWithItemsAsync(id, cancellationToken);
        if (order == null) return false;

        // Cancelling twice must not put the stock back twice.
        if (order.Status == OrderStatus.Cancelled) return true;

        order.Status = OrderStatus.Cancelled;
        order.CancelReason = reason;
        order.UpdatedAt = UtcNow;

        // Restore inventory
        foreach (var item in order.OrderItems)
        {
            var inventoryItem = item.InventoryItem
                ?? await _inventoryRepository.GetByIdAsync(item.InventoryItemId, cancellationToken);
            if (inventoryItem != null)
            {
                inventoryItem.Quantity += item.Quantity;
                await _inventoryRepository.UpdateAsync(inventoryItem, cancellationToken);
            }
        }

        // Give back the points used on this bill, and take back exactly what it gave. The balance
        // may go below zero when the customer has already spent the points: buying, redeeming and
        // cancelling must not leave a profit.
        if ((order.PointsEarned > 0 || order.PointsRedeemed > 0) && order.CustomerId.HasValue)
        {
            var customer = order.Customer ?? await _customerRepository.GetByIdAsync(order.CustomerId.Value, cancellationToken);
            if (customer != null)
            {
                if (order.PointsRedeemed > 0)
                    await MovePointsAsync(customer, order, LoyaltyTransactionType.Returned, order.PointsRedeemed, order.UpdatedAt.Value, cancellationToken);
                if (order.PointsEarned > 0)
                    await MovePointsAsync(customer, order, LoyaltyTransactionType.Reversed, order.PointsEarned, order.UpdatedAt.Value, cancellationToken);
            }
        }

        await _orderRepository.UpdateAsync(order, cancellationToken);
        await _orderRepository.SaveChangesAsync(cancellationToken);

        return true;
    }

    /// <summary>
    /// Adds (Earned, Returned) or takes away (Redeemed, Reversed) points because of a bill, with a
    /// history line that names the bill.
    /// </summary>
    private async Task MovePointsAsync(Customer customer, Order order, LoyaltyTransactionType type, int points, DateTime now, CancellationToken cancellationToken)
    {
        var adds = type is LoyaltyTransactionType.Earned or LoyaltyTransactionType.Returned;
        customer.LoyaltyPoints += adds ? points : -points;
        customer.UpdatedAt = now;
        await _customerRepository.UpdateAsync(customer, cancellationToken);

        await _loyalty.AddAsync(new LoyaltyTransaction
        {
            Id = Guid.NewGuid(),
            TenantId = order.TenantId,
            CustomerId = customer.Id,
            Type = type,
            Points = points,
            OrderId = order.Id,
            Description = order.OrderNumber,
            CreatedAt = now
        }, cancellationToken);
    }

    /// <summary>The day of the sale on the shop's clock, as on the receipt, and a random part.</summary>
    private string GenerateOrderNumber(DateTime soldAtUtc)
    {
        var day = TimeZoneInfo.ConvertTimeFromUtc(soldAtUtc, _shopTimeZone).ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        return $"ORD-{day}-{Guid.NewGuid().ToString()[..8].ToUpper()}";
    }

    private static OrderDto MapToOrderDto(Order order)
    {
        var customer = order.Customer;
        return new OrderDto
        {
            Id = order.Id,
            OrderNumber = order.OrderNumber,
            CustomerId = order.CustomerId,
            CustomerName = customer != null ? $"{customer.FirstName} {customer.LastName}".Trim() : string.Empty,
            TotalAmount = order.TotalAmount,
            DiscountAmount = order.DiscountAmount,
            TaxAmount = order.TaxAmount,
            NetAmount = order.NetAmount,
            VatMode = order.VatMode,
            VatRatePercent = order.VatRatePercent,
            PointsEarned = order.PointsEarned,
            PointsRedeemed = order.PointsRedeemed,
            PointsDiscount = order.PointsDiscount,
            SoldByName = order.SoldByName,
            Status = order.Status,
            PaymentMethod = order.PaymentMethod,
            CreatedAt = order.CreatedAt,
            CompletedAt = order.CompletedAt,
            CancelReason = order.CancelReason,
            ReceivedAt = order.ReceivedAt,
            SentByName = order.SentByName,
            DeviceSoldAt = order.DeviceSoldAt,
            TillNetAmount = order.TillNetAmount,
            OverDiscountLimitPercent = order.OverDiscountLimitPercent,
            CustomerMissing = order.MissingCustomerId.HasValue,
            Items = order.OrderItems.Select(oi => new OrderItemDto
            {
                Id = oi.Id,
                InventoryItemId = oi.InventoryItemId,
                ItemName = oi.InventoryItem?.Name ?? "Unknown",
                Quantity = oi.Quantity,
                UnitPrice = oi.UnitPrice,
                ListPrice = oi.ListPrice,
                Discount = oi.Discount,
                Subtotal = oi.Subtotal
            }).ToList()
        };
    }
}
