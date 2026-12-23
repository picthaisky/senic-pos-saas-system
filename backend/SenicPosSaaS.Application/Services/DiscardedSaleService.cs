using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

/// <summary>
/// Bills made offline that a manager throws away instead of sending. Money was taken for each of
/// them, so who, when, how much and why is kept, as an entry of the change history.
/// </summary>
public interface IDiscardedSaleService
{
    /// <summary>
    /// Keeps the record. Repeating it changes nothing. Throws <see cref="ConflictException"/> when
    /// the bill is recorded as a sale.
    /// </summary>
    Task<DiscardedSaleDto> DiscardAsync(Guid tenantId, DiscardSaleDto dto, CancellationToken cancellationToken = default);

    /// <summary>Newest first; page and page size are brought into range.</summary>
    Task<PageDto<DiscardedSaleDto>> SearchPageAsync(Guid tenantId, int page, int pageSize, CancellationToken cancellationToken = default);

    /// <summary>The record of one bill; null when it was not thrown away.</summary>
    Task<DiscardedSaleDto?> FindAsync(Guid tenantId, Guid clientOrderId, CancellationToken cancellationToken = default);
}

public class DiscardedSaleService : IDiscardedSaleService
{
    /// <summary>
    /// Held (<see cref="ITenantLock"/>, by clientOrderId) while a bill sent later is recorded and
    /// while one is thrown away, so that a bill never ends up as both.
    /// </summary>
    public const string LockName = "offline-sale";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IAuditLogRepository _history;
    private readonly IRepository<AuditLog> _entries;
    private readonly IOrderRepository _orders;
    private readonly IRepository<User> _users;
    private readonly ICurrentUser _currentUser;
    private readonly ITenantLock _locks;
    private readonly TimeProvider _clock;
    private readonly TimeZoneInfo _shopTimeZone;

    public DiscardedSaleService(
        IAuditLogRepository history,
        IRepository<AuditLog> entries,
        IOrderRepository orders,
        IRepository<User> users,
        ICurrentUser currentUser,
        ITenantLock locks,
        TimeProvider clock,
        TimeZoneInfo shopTimeZone)
    {
        _history = history;
        _entries = entries;
        _orders = orders;
        _users = users;
        _currentUser = currentUser;
        _locks = locks;
        _clock = clock;
        _shopTimeZone = shopTimeZone;
    }

    public async Task<DiscardedSaleDto> DiscardAsync(Guid tenantId, DiscardSaleDto dto, CancellationToken cancellationToken = default)
    {
        var clientOrderId = dto.ClientOrderId!.Value;
        await using var held = await _locks.AcquireAsync(clientOrderId, LockName, cancellationToken);

        var recorded = await _orders.GetByClientOrderIdAsync(tenantId, clientOrderId, cancellationToken);
        if (recorded != null)
            throw new ConflictException(ErrorCodes.SaleAlreadyRecorded, $"The bill is recorded already, as {recorded.OrderNumber}.", ("number", recorded.OrderNumber));

        // The answer of the first time was lost, or two people pressed the button.
        if (await FindAsync(tenantId, clientOrderId, cancellationToken) is { } known)
            return known;

        var seller = dto.SoldByUserId is { } sellerId ? await _users.GetByIdAsync(sellerId, cancellationToken) : null;
        var soldAt = dto.SoldAt?.UtcDateTime;
        var entry = new AuditLog
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            UserId = _currentUser.UserId ?? Guid.Empty,
            // Not an action of its own: it is stored as text, and an older version could not read it.
            Action = AuditAction.Deleted,
            EntityType = AuditLog.OfflineSale,
            EntityId = clientOrderId,
            EntityLabel = LabelOf(soldAt, dto.Total),
            Changes = JsonSerializer.Serialize(new Record
            {
                Total = new(dto.Total),
                SoldAt = new(soldAt),
                SoldBy = new(seller?.TenantId == tenantId ? seller.Name : null),
                PaymentMethod = new(dto.PaymentMethod),
                DiscountAmount = new(dto.DiscountAmount),
                Items = new(dto.Items),
                RefusalCode = new(string.IsNullOrWhiteSpace(dto.RefusalCode) ? null : dto.RefusalCode),
                Reason = new(null, dto.Reason)
            }, Json),
            CreatedAt = _clock.GetUtcNow().UtcDateTime
        };
        await _entries.AddAsync(entry, cancellationToken);
        await _entries.SaveChangesAsync(cancellationToken);
        await held.CommitAsync(cancellationToken);

        return (await MapAsync(tenantId, [entry], cancellationToken)).Single();
    }

    public async Task<PageDto<DiscardedSaleDto>> SearchPageAsync(Guid tenantId, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        page = Math.Max(page, 1);
        pageSize = Math.Clamp(pageSize, 1, AuditLogService.MaxPageSize);
        var (items, total) = await _history.SearchAsync(tenantId, AuditLog.OfflineSale, null, (page - 1) * pageSize, pageSize, cancellationToken);
        return new PageDto<DiscardedSaleDto>
        {
            Items = await MapAsync(tenantId, items, cancellationToken),
            Total = total,
            Page = page,
            PageSize = pageSize
        };
    }

    public async Task<DiscardedSaleDto?> FindAsync(Guid tenantId, Guid clientOrderId, CancellationToken cancellationToken = default)
    {
        var (items, _) = await _history.SearchAsync(tenantId, AuditLog.OfflineSale, clientOrderId, 0, 1, cancellationToken);
        return (await MapAsync(tenantId, items, cancellationToken)).FirstOrDefault();
    }

    /// <summary>What a person recognises the bill by in a list: when, on the shop's clock, and how much.</summary>
    private string LabelOf(DateTime? soldAtUtc, decimal total)
    {
        var amount = total.ToString("#,##0.00", CultureInfo.InvariantCulture);
        return soldAtUtc is { } soldAt
            ? $"{TimeZoneInfo.ConvertTimeFromUtc(soldAt, _shopTimeZone).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)} · {amount}"
            : amount;
    }

    private async Task<List<DiscardedSaleDto>> MapAsync(Guid tenantId, IReadOnlyList<AuditLog> entries, CancellationToken cancellationToken)
    {
        if (entries.Count == 0) return [];
        var userIds = entries.Select(e => e.UserId).Distinct().ToList();
        var names = (await _users.FindAsync(u => u.TenantId == tenantId && userIds.Contains(u.Id), cancellationToken))
            .ToDictionary(u => u.Id, u => u.Name);
        return entries.Select(entry =>
        {
            var record = JsonSerializer.Deserialize<Record>(entry.Changes, Json)!;
            return new DiscardedSaleDto
            {
                ClientOrderId = entry.EntityId,
                DiscardedAt = entry.CreatedAt,
                DiscardedByName = names.GetValueOrDefault(entry.UserId),
                SoldAt = record.SoldAt.Old,
                SoldByName = record.SoldBy.Old,
                PaymentMethod = record.PaymentMethod.Old ?? default,
                DiscountAmount = record.DiscountAmount.Old ?? 0,
                Total = record.Total.Old ?? 0,
                Items = record.Items.Old ?? [],
                RefusalCode = record.RefusalCode.Old,
                Reason = record.Reason.New ?? string.Empty
            };
        }).ToList();
    }

    /// <summary>One field in the shape of the change history: what there was, and what there is.</summary>
    private readonly record struct Change<T>(T? Old, T? New = default);

    /// <summary>The "changes" of the entry.</summary>
    private sealed class Record
    {
        public Change<decimal?> Total { get; init; }
        public Change<DateTime?> SoldAt { get; init; }
        public Change<string> SoldBy { get; init; }
        public Change<PaymentMethod?> PaymentMethod { get; init; }
        public Change<decimal?> DiscountAmount { get; init; }
        public Change<List<DiscardedItemDto>> Items { get; init; }
        public Change<string> RefusalCode { get; init; }
        public Change<string> Reason { get; init; }
    }
}
