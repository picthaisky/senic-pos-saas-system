using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SenicPosSaaS.Application.Services;

namespace SenicPosSaaS.API.Controllers;

/// <summary>
/// Serves item pictures. Open to anyone who has the address: an &lt;img&gt; cannot send the sign-in
/// token, the name of a picture cannot be guessed, and a product picture is not a secret.
/// </summary>
[ApiController]
[AllowAnonymous]
[Route("api/images")]
public class ImagesController : ControllerBase
{
    private readonly IFileStorage _storage;

    public ImagesController(IFileStorage storage)
    {
        _storage = storage;
    }

    /// <summary>
    /// The picture, or with <c>size=small</c> the small one made for lists. A picture without a
    /// small one answers with itself, so a list can ask for the small one of any picture.
    /// </summary>
    [HttpGet("{tenantId:guid}/{name}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public IActionResult Get(Guid tenantId, string name, [FromQuery] string? size = null)
    {
        if (!ItemImages.IsValidName(name)) return NotFound();
        var key = ItemImages.Key(tenantId, name);
        var small = size == "small" ? _storage.OpenRead(ItemImages.SmallKey(key)) : null;
        var stream = small ?? _storage.OpenRead(key);
        if (stream == null) return NotFound();
        // The small one need not be of the same type as the picture whose name it goes by.
        var contentType = (small != null ? ItemImages.ContentTypeOf(small) : null) ?? ItemImages.ContentTypeOf(name)!;

        // A new picture gets a new name, so this one never changes.
        Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(stream, contentType);
    }
}
