using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using SenicPosSaaS.Application.DTOs.Platform;

namespace SenicPosSaaS.Tests.Api;

/// <summary>What the tenants platform sends, for tests that need a tenant or an entitlement.</summary>
public static class PlatformCalls
{
    public const string V1 = "/internal/platform/v1";

    public static readonly string[] AllFeatures = ["reports_export", "item_import", "audit_log", "push_notifications"];

    public record NewTenant(Guid Id, string OwnerEmail);

    public static object TenantBody(string name, string? ownerEmail, string? password = ApiFactory.Password) => new
    {
        name,
        taxId = "0105556000011",
        email = "contact@shop.test",
        phone = "02-000-0000",
        address = "1 Test Road",
        owner = ownerEmail == null ? null : new { email = ownerEmail, displayName = "First Owner", password }
    };

    /// <summary>A new tenant whose owner signs in with <see cref="ApiFactory.Password"/>.</summary>
    public static async Task<NewTenant> CreateTenantAsync(this HttpClient platform, string name = "Platform Shop")
    {
        var id = Guid.NewGuid();
        var ownerEmail = $"owner-{id:N}@shop.test";
        var response = await platform.PutAsJsonAsync($"{V1}/tenants/{id}", TenantBody(name, ownerEmail));
        response.StatusCode.Should().Be(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return new NewTenant(id, ownerEmail);
    }

    public static object Entitlement(
        long version,
        string status = "Active",
        object? limits = null,
        string[]? features = null,
        DateTime? validUntil = null,
        DateTime? blockAfter = null,
        string planCode = "pro",
        string planName = "Pro") => new
        {
            version,
            status,
            planCode,
            planName,
            validUntil = validUntil ?? DateTime.UtcNow.AddDays(30),
            blockAfter,
            limits = limits ?? new { },
            features = features ?? AllFeatures,
            issuedAt = DateTime.UtcNow
        };

    public static Task<HttpResponseMessage> SendEntitlementAsync(this HttpClient platform, Guid tenantId, object entitlement) =>
        platform.PutAsJsonAsync($"{V1}/tenants/{tenantId}/entitlement", entitlement);

    /// <summary>Pushes the entitlement and checks it was accepted.</summary>
    public static async Task<EntitlementDto> PutEntitlementAsync(this HttpClient platform, Guid tenantId, object entitlement)
    {
        var response = await platform.SendEntitlementAsync(tenantId, entitlement);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<EntitlementDto>(ApiFactory.Json))!;
    }

    /// <summary>
    /// An announcement as the platform sends it. By default it started an hour ago, has no end
    /// and is for every tenant.
    /// </summary>
    public static object Announcement(
        Guid id,
        long version = 1,
        string title = "Maintenance tonight",
        string message = "The system will be down from 01:00 to 02:00.",
        string severity = "Info",
        DateTime? startsAt = null,
        DateTime? endsAt = null,
        string[]? planCodes = null,
        Guid[]? tenantIds = null) => new
        {
            id,
            version,
            title,
            message,
            severity,
            startsAt = startsAt ?? DateTime.UtcNow.AddHours(-1),
            endsAt,
            audience = new { planCodes = planCodes ?? [], tenantIds = tenantIds ?? [] }
        };

    public static Task<HttpResponseMessage> SendAnnouncementAsync(this HttpClient platform, Guid id, object announcement) =>
        platform.PutAsJsonAsync($"{V1}/announcements/{id}", announcement);

    /// <summary>Puts the announcement and checks it was accepted; returns the one now held.</summary>
    public static async Task<AnnouncementDto> PutAnnouncementAsync(this HttpClient platform, Guid id, object announcement)
    {
        var response = await platform.SendAnnouncementAsync(id, announcement);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<AnnouncementDto>(ApiFactory.Json))!;
    }
}
