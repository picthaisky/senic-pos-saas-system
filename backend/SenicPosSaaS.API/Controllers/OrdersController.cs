using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.API.Controllers;

[Route("api/[controller]")]
public class OrdersController : TenantControllerBase
{
    private readonly IOrderService _orderService;
    private readonly TimeZoneInfo _businessTimeZone;
    private readonly ILogger<OrdersController> _logger;

    public OrdersController(IOrderService orderService, TimeZoneInfo businessTimeZone, ILogger<OrdersController> logger)
    {
        _orderService = orderService;
        _businessTimeZone = businessTimeZone;
        _logger = logger;
    }

    /// <summary>
    /// Orders of the tenant, newest first. <paramref name="from"/> and <paramref name="to"/> are
    /// calendar days (yyyy-MM-dd) in the shop's time zone, both inclusive. With
    /// <paramref name="page"/> the answer is one page (<see cref="OrderPageDto"/>); without it,
    /// the whole list as an array, which is kept for clients written before paging and will be
    /// removed.
    /// </summary>
    [HttpGet]
    [Authorize(Roles = Roles.Reporting)]
    [ProducesResponseType(typeof(OrderPageDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> GetOrders(
        [FromQuery] DateOnly? from,
        [FromQuery] DateOnly? to,
        [FromQuery] OrderStatus? status,
        [FromQuery] int? page = null,
        [FromQuery] int pageSize = PageRequest.DefaultPageSize,
        [FromQuery] string? sort = null,
        CancellationToken cancellationToken = default)
    {
        DateTime? fromUtc = from.HasValue
            ? TimeZoneInfo.ConvertTimeToUtc(from.Value.ToDateTime(TimeOnly.MinValue), _businessTimeZone)
            : null;
        DateTime? toUtc = to.HasValue
            ? TimeZoneInfo.ConvertTimeToUtc(to.Value.AddDays(1).ToDateTime(TimeOnly.MinValue), _businessTimeZone)
            : null;

        if (page == null)
            return Ok(await _orderService.SearchOrdersAsync(TenantId, fromUtc, toUtc, status, cancellationToken));

        if (!SortSpec.TryParse(sort, SortFields.Orders, out var order))
            return ValidationProblem(new ValidationProblemDetails(new Dictionary<string, string[]>
            {
                ["sort"] = [$"Unknown sort field. Use one of: {string.Join(", ", SortFields.Orders)}; prefix with '-' for descending."]
            }));

        return Ok(await _orderService.SearchOrdersPageAsync(TenantId, fromUtc, toUtc, status, order, page.Value, pageSize, cancellationToken));
    }

    /// <summary>
    /// What the caller sold today (the shop's day), on whichever device: totals, and the latest
    /// bills. A shop can switch this off for its cashiers.
    /// </summary>
    [HttpGet("mine")]
    [Authorize(Roles = Roles.Sellers)]
    [ProducesResponseType(typeof(OwnSalesDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<OwnSalesDto>> GetOwnSales([FromServices] ICurrentUser user, CancellationToken cancellationToken) =>
        Ok(await _orderService.GetOwnSalesAsync(TenantId, user.UserId ?? Guid.Empty, cancellationToken));

    /// <summary>
    /// Keeps the record of a bill made offline that is thrown away instead of sent. The app deletes
    /// its copy only after this has answered. Repeating it changes nothing.
    /// </summary>
    [HttpPost("discarded")]
    [Authorize(Roles = Roles.Managers)]
    [ProducesResponseType(typeof(DiscardedSaleDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DiscardedSaleDto>> Discard([FromBody] DiscardSaleDto dto, [FromServices] IDiscardedSaleService discarded, CancellationToken cancellationToken)
    {
        var record = await discarded.DiscardAsync(TenantId, dto, cancellationToken);
        _logger.LogInformation("Offline sale {ClientOrderId} discarded", record.ClientOrderId);
        return Ok(record);
    }

    /// <summary>
    /// The bills thrown away, newest first. Not a feature of a plan, unlike the change history they
    /// are kept in: money that is not in the sales must be visible to every shop.
    /// </summary>
    [HttpGet("discarded")]
    [Authorize(Roles = Roles.Managers)]
    [ProducesResponseType(typeof(PageDto<DiscardedSaleDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<PageDto<DiscardedSaleDto>>> GetDiscarded(
        [FromServices] IDiscardedSaleService discarded,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = PageRequest.DefaultPageSize,
        CancellationToken cancellationToken = default) =>
        Ok(await discarded.SearchPageAsync(TenantId, page, pageSize, cancellationToken));

    [HttpGet("{id:guid}")]
    [ProducesResponseType(typeof(OrderDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<OrderDto>> GetOrderById(Guid id, CancellationToken cancellationToken)
    {
        var order = await _orderService.GetOrderByIdAsync(id, cancellationToken);
        if (order == null)
            return NotFound();

        return Ok(order);
    }

    /// <summary>
    /// The bill's receipt as a PDF, in Thai, as the web app prints it: a receipt, not a tax
    /// invoice. The shop's name and address are the settings as they are now. For every role
    /// that can see the bill; the tenant is the caller's, so another shop's bill is not found.
    /// </summary>
    [HttpGet("{id:guid}/receipt")]
    [Produces("application/pdf")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetReceipt(
        Guid id,
        [FromServices] IShopSettingsService settings,
        [FromServices] IReceiptPdf receipt,
        CancellationToken cancellationToken)
    {
        var order = await _orderService.GetOrderByIdAsync(id, cancellationToken);
        if (order == null)
            return NotFound();

        var shop = await settings.GetAsync(TenantId, cancellationToken);
        var pdf = receipt.Build(order, shop, _businessTimeZone);
        // Shown in the browser, and named after the bill when saved.
        Response.Headers.ContentDisposition = new System.Net.Mime.ContentDisposition { Inline = true, FileName = $"receipt-{order.OrderNumber}.pdf" }.ToString();
        Response.Headers.CacheControl = "private, no-store";
        return File(pdf, "application/pdf");
    }

    /// <summary>
    /// Records a sale. Repeating a request with the same <c>clientOrderId</c> returns the order
    /// created the first time instead of creating another.
    /// </summary>
    [HttpPost]
    [Authorize(Roles = Roles.Sellers)]
    [ProducesResponseType(typeof(OrderDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<OrderDto>> CreateOrder([FromBody] CreateOrderDto dto, CancellationToken cancellationToken)
    {
        dto.TenantId = TenantId;
        var order = await _orderService.CreateOrderAsync(dto, cancellationToken);
        _logger.LogInformation("Order {OrderNumber} created successfully", order.OrderNumber);
        return CreatedAtAction(nameof(GetOrderById), new { id = order.Id }, order);
    }

    /// <summary>
    /// Cancels a bill and gives back its stock and points. The body is optional: an app from before
    /// reasons were asked for sends none, and the bill then has no reason.
    /// </summary>
    [HttpPost("{id:guid}/cancel")]
    [Authorize(Roles = Roles.Managers)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> CancelOrder(
        Guid id,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CancelOrderDto? dto,
        CancellationToken cancellationToken)
    {
        var result = await _orderService.CancelOrderAsync(id, dto?.Reason, cancellationToken);
        if (!result)
            return NotFound();

        _logger.LogInformation("Order {OrderId} cancelled successfully", id);
        return Ok(new { message = "Order cancelled successfully" });
    }
}
