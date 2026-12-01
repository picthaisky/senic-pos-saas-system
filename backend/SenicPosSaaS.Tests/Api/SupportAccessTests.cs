using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.API.Controllers;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using static SenicPosSaaS.Tests.Api.PlatformCalls;

namespace SenicPosSaaS.Tests.Api;

/// <summary>The API with support access switched on (SupportAccess:Enabled).</summary>
public class SupportApiFactory : ApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder) =>
        builder.UseSetting("SupportAccess:Enabled", "true");
}

/// <summary>Switched on, with plans enforced.</summary>
public class EnforcedSupportApiFactory : ApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder)
    {
        builder.UseSetting("SupportAccess:Enabled", "true");
        builder.UseSetting("PlatformIntegration:EnforceEntitlements", "true");
    }
}

/// <summary>Switched on, but with no public address to build a link from.</summary>
public class SupportWithoutAddressApiFactory : ApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder)
    {
        builder.UseSetting("SupportAccess:Enabled", "true");
        builder.UseSetting("OwnerRecovery:PublicUrl", "");
    }
}

public abstract class SupportTestsBase
{
    protected const string Actor = "nok@senic.test";
    protected const string LinkPrefix = "https://pos.example.com/auth/support#token=";

    protected readonly ApiFactory Factory;

    protected SupportTestsBase(ApiFactory factory)
    {
        Factory = factory;
    }

    protected static async Task<string> CodeOfAsync(HttpResponseMessage response, HttpStatusCode expected)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()!;
    }

    protected static Task<HttpResponseMessage> AskAsync(HttpClient platform, Guid tenantId, object? body = null) =>
        platform.PostAsJsonAsync($"{V1}/tenants/{tenantId}/impersonation", body ?? new { actor = Actor, reason = "The owner asked why a report is empty" });

    protected static async Task<string> NewTokenAsync(HttpClient platform, Guid tenantId)
    {
        var response = await AskAsync(platform, tenantId);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        var link = (await response.Content.ReadFromJsonAsync<ImpersonationLinkDto>(ApiFactory.Json))!;
        link.LoginUrl.Should().StartWith(LinkPrefix);
        return link.LoginUrl[LinkPrefix.Length..];
    }

    protected static Task<HttpResponseMessage> StartAsync(HttpClient client, string token) =>
        client.PostAsJsonAsync("/api/auth/support-session", new { token });

    /// <summary>A new shop and a client that holds a support session in it.</summary>
    protected async Task<(HttpClient Support, NewTenant Tenant, AuthResponseDto Session)> NewSessionAsync()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var client = await Factory.AnonymousAsync();
        var response = await StartAsync(client, await NewTokenAsync(platform, tenant.Id));
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        var session = (await response.Content.ReadFromJsonAsync<AuthResponseDto>(ApiFactory.Json))!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.AccessToken);
        return (client, tenant, session);
    }
}

public class SupportAccessOffTests : SupportTestsBase, IClassFixture<ApiFactory>
{
    public SupportAccessOffTests(ApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task ByDefault_ThereIsNone_WhateverIsSent()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        (await platform.GetFromJsonAsync<JsonElement>($"{V1}/capabilities")).GetProperty("supportsImpersonation").GetBoolean().Should().BeFalse();
        (await CodeOfAsync(await AskAsync(platform, tenant.Id), HttpStatusCode.NotImplemented)).Should().Be("impersonation_not_supported");
        (await CodeOfAsync(await AskAsync(platform, tenant.Id, new { }), HttpStatusCode.NotImplemented)).Should().Be("impersonation_not_supported");
        (await CodeOfAsync(await AskAsync(platform, Guid.NewGuid()), HttpStatusCode.NotImplemented)).Should().Be("impersonation_not_supported");
        (await CodeOfAsync(await platform.PostAsync($"{V1}/tenants/{tenant.Id}/impersonation", new StringContent("not json")), HttpStatusCode.NotImplemented))
            .Should().Be("impersonation_not_supported");
    }

    [Fact]
    public async Task ALinkMadeWhileItWasOn_NoLongerWorks()
    {
        var token = "made-while-on";
        await Factory.WithDbAsync(async db =>
        {
            db.SupportSessions.Add(new SupportSession
            {
                Id = Guid.NewGuid(),
                TenantId = ApiFactory.TenantA,
                Actor = Actor,
                TokenHash = SenicPosSaaS.Application.Common.SecretToken.Hash(token),
                Reason = "x",
                ExpiresAt = DateTime.UtcNow.AddMinutes(5),
                CreatedAt = DateTime.UtcNow
            });
            await db.SaveChangesAsync();
        });

        (await CodeOfAsync(await StartAsync(await Factory.AnonymousAsync(), token), HttpStatusCode.BadRequest)).Should().Be("support_link_invalid");
    }
}

public class SupportAccessWithoutAddressTests : SupportTestsBase, IClassFixture<SupportWithoutAddressApiFactory>
{
    public SupportAccessWithoutAddressTests(SupportWithoutAddressApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task SwitchedOnWithoutAPublicAddress_ThereIsNone()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        (await platform.GetFromJsonAsync<JsonElement>($"{V1}/capabilities")).GetProperty("supportsImpersonation").GetBoolean().Should().BeFalse();
        (await CodeOfAsync(await AskAsync(platform, tenant.Id), HttpStatusCode.NotImplemented)).Should().Be("impersonation_not_supported");
    }
}

/// <summary>Switched on, on PostgreSQL: real unique indexes and real locks.</summary>
public class SupportPostgresApiFactory : PostgresApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder) =>
        builder.UseSetting("SupportAccess:Enabled", "true");
}

public class SupportAccessTests : SupportAccessScenarios, IClassFixture<SupportApiFactory>
{
    public SupportAccessTests(SupportApiFactory factory) : base(factory)
    {
    }
}

[Trait("Category", "Postgres")]
public class SupportAccessPostgresTests : SupportAccessScenarios, IClassFixture<SupportPostgresApiFactory>
{
    public SupportAccessPostgresTests(SupportPostgresApiFactory factory) : base(factory)
    {
    }
}

public abstract class SupportAccessScenarios : SupportTestsBase
{
    protected SupportAccessScenarios(ApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task Capabilities_SayItIsSupported()
    {
        var capabilities = await (await Factory.PlatformAsync()).GetFromJsonAsync<JsonElement>($"{V1}/capabilities");

        capabilities.GetProperty("supportsImpersonation").GetBoolean().Should().BeTrue();
    }

    [Fact]
    public async Task ALink_OpensTheApp_WorksForMinutes_AndIsNotCached()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        var response = await AskAsync(platform, tenant.Id);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Headers.CacheControl!.NoStore.Should().BeTrue();
        var link = (await response.Content.ReadFromJsonAsync<ImpersonationLinkDto>(ApiFactory.Json))!;
        link.LoginUrl.Should().StartWith(LinkPrefix);
        link.LoginUrl[LinkPrefix.Length..].Length.Should().BeGreaterThanOrEqualTo(43);
        link.ExpiresAt.Should().BeCloseTo(DateTime.UtcNow.AddMinutes(5), TimeSpan.FromSeconds(30));
    }

    [Fact]
    public async Task OnlyTheHashOfTheToken_IsStored()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var token = await NewTokenAsync(platform, tenant.Id);

        await Factory.WithDbAsync(async db =>
        {
            var row = await db.SupportSessions.SingleAsync(s => s.TenantId == tenant.Id);
            row.TokenHash.Should().Be(SenicPosSaaS.Application.Common.SecretToken.Hash(token)).And.NotContain(token);
            row.Actor.Should().Be(Actor);
            row.UsedAt.Should().BeNull();
        });
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("{\"actor\":\"a@b.test\"}")]
    [InlineData("{\"reason\":\"why\"}")]
    [InlineData("{\"actor\":\"   \",\"reason\":\"why\"}")]
    [InlineData("{\"actor\":\"a@b.test\",\"reason\":\" \"}")]
    [InlineData("{\"actor\":5,\"reason\":\"why\"}")]
    [InlineData("null")]
    [InlineData("not json")]
    [InlineData("")]
    public async Task ARequestWithoutWhoAndWhy_IsRefused(string body)
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        var response = await platform.PostAsync($"{V1}/tenants/{tenant.Id}/impersonation", new StringContent(body, System.Text.Encoding.UTF8, "application/json"));

        (await CodeOfAsync(response, HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        await Factory.WithDbAsync(async db => (await db.SupportSessions.CountAsync(s => s.TenantId == tenant.Id)).Should().Be(0));
    }

    [Fact]
    public async Task WhoAndWhy_HaveAMaximumLength()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        (await CodeOfAsync(await AskAsync(platform, tenant.Id, new { actor = new string('a', 201), reason = "why" }), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await CodeOfAsync(await AskAsync(platform, tenant.Id, new { actor = Actor, reason = new string('r', 501) }), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await AskAsync(platform, tenant.Id, new { actor = new string('a', 200), reason = new string('r', 500) })).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task ATenantItDoesNotHave_Or_WithNoActiveOwner_GetsNoLink()
    {
        var platform = await Factory.PlatformAsync();
        var ownerless = await platform.CreateTenantAsync();
        await Factory.WithDbAsync(async db =>
        {
            foreach (var user in await db.Users.Where(u => u.TenantId == ownerless.Id).ToListAsync())
                user.IsActive = false;
            await db.SaveChangesAsync();
        });

        (await CodeOfAsync(await AskAsync(platform, Guid.NewGuid()), HttpStatusCode.NotFound)).Should().Be("tenant_not_found");
        (await CodeOfAsync(await AskAsync(platform, ownerless.Id), HttpStatusCode.NotFound)).Should().Be("no_active_user");
    }

    [Fact]
    public async Task TheLink_StartsASessionThatIsNobodyOfTheShop_WithoutACookie()
    {
        var (_, tenant, session) = await NewSessionAsync();

        session.User.IsSupport.Should().BeTrue();
        session.User.Id.Should().Be(Guid.Empty);
        session.User.Email.Should().Be(Actor);
        session.User.Name.Should().Be(SupportIdentity.DisplayName);
        session.User.TenantId.Should().Be(tenant.Id);
        session.User.Role.Should().Be(UserRole.Owner);
        session.ExpiresAt.Should().BeCloseTo(DateTime.UtcNow.AddMinutes(30), TimeSpan.FromSeconds(30));

        var jwt = new Microsoft.IdentityModel.JsonWebTokens.JsonWebToken(session.AccessToken);
        jwt.Claims.Should().NotContain(c => c.Type == AppClaims.UserId);
        jwt.Claims.Should().Contain(c => c.Type == AppClaims.SupportSession);
        jwt.ValidTo.Should().BeCloseTo(session.ExpiresAt, TimeSpan.FromSeconds(1));
    }

    [Fact]
    public async Task StartingASession_SetsNoCookie_AndLeavesAUsersOwnSessionAlone()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        // A browser in which the shop's owner is signed in.
        var browser = await Factory.SignInAsync(tenant.OwnerEmail, tenant.Id);

        var response = await StartAsync(browser, await NewTokenAsync(platform, tenant.Id));

        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        response.Headers.Contains("Set-Cookie").Should().BeFalse();
        response.Headers.CacheControl!.NoStore.Should().BeTrue();
        // The owner's refresh cookie still works.
        browser.DefaultRequestHeaders.Authorization = null;
        (await browser.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task ALink_WorksOnce()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var token = await NewTokenAsync(platform, tenant.Id);
        var client = await Factory.AnonymousAsync();

        (await StartAsync(client, token)).StatusCode.Should().Be(HttpStatusCode.OK);

        (await CodeOfAsync(await StartAsync(client, token), HttpStatusCode.BadRequest)).Should().Be("support_link_invalid");
    }

    [Fact]
    public async Task AnUnknownOrExpiredLink_GetsTheSameAnswer()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var token = await NewTokenAsync(platform, tenant.Id);
        await Factory.WithDbAsync(async db =>
        {
            var row = await db.SupportSessions.SingleAsync(s => s.TenantId == tenant.Id);
            row.ExpiresAt = DateTime.UtcNow.AddSeconds(-1);
            await db.SaveChangesAsync();
        });
        var client = await Factory.AnonymousAsync();

        var expired = await StartAsync(client, token);
        var unknown = await StartAsync(client, "no-such-token");

        (await CodeOfAsync(expired, HttpStatusCode.BadRequest)).Should().Be("support_link_invalid");
        (await CodeOfAsync(unknown, HttpStatusCode.BadRequest)).Should().Be("support_link_invalid");
        (await client.PostAsJsonAsync("/api/auth/support-session", new { })).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task TheSession_ReadsWhatAnOwnerReads_OfItsOwnShopOnly()
    {
        var (support, tenant, _) = await NewSessionAsync();
        await Factory.AddItemAsync(tenant.Id, "Theirs", 10m, 5);
        await Factory.AddItemAsync(ApiFactory.TenantA, "Someone else's", 10m, 5);

        foreach (var path in new[] { "/api/inventory", "/api/users", "/api/audit-logs", "/api/shop-settings", "/api/shop-settings/login-code", "/api/orders", "/api/customers" })
            (await support.GetAsync(path)).StatusCode.Should().Be(HttpStatusCode.OK, path);

        var items = await support.GetStringAsync("/api/inventory");
        items.Should().Contain("Theirs").And.NotContain("Someone else's");

        var me = (await support.GetFromJsonAsync<UserDto>("/api/auth/me", ApiFactory.Json))!;
        me.IsSupport.Should().BeTrue();
        me.Email.Should().Be(Actor);
        me.TenantId.Should().Be(tenant.Id);
        me.Id.Should().Be(Guid.Empty);
    }

    /// <summary>
    /// Every route of the API that is not a read, whatever it is and whoever may call it. New
    /// endpoints are covered the day they are added.
    /// </summary>
    [Fact]
    public async Task TheSession_CannotCallAnythingThatIsNotARead()
    {
        var (support, _, _) = await NewSessionAsync();
        var endpoints = Factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>().ToList();
        var tried = 0;

        foreach (var endpoint in endpoints)
        {
            var path = "/" + string.Join('/', endpoint.RoutePattern.PathSegments.Select(segment =>
                string.Concat(segment.Parts.Select(part => part is Microsoft.AspNetCore.Routing.Patterns.RoutePatternLiteralPart literal ? literal.Content : Guid.NewGuid().ToString()))));
            // The integration API is not on the public port at all.
            if (path.StartsWith("/internal")) continue;
            var actsForNobody = endpoint.Metadata.GetMetadata<IgnoreSignedInUserAttribute>() != null;

            foreach (var method in endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["POST"])
            {
                if (method is "GET" or "HEAD" or "OPTIONS" && !path.StartsWith("/hubs")) continue;

                var response = await support.SendAsync(new HttpRequestMessage(new HttpMethod(method), path) { Content = JsonContent.Create(new { }) });

                if (actsForNobody)
                    response.StatusCode.Should().NotBe(HttpStatusCode.Forbidden, $"{method} {path} acts for nobody");
                else
                    (await CodeOfAsync(response, HttpStatusCode.Forbidden)).Should().Be("support_read_only", $"{method} {path}");
                tried++;
            }
        }

        // Sales, stock, customers, users, settings, pictures, push, passwords, sign-out, the hub ...
        tried.Should().BeGreaterThan(25);
        endpoints.Should().Contain(e => e.RoutePattern.RawText == "api/auth/logout");
    }

    [Theory]
    [InlineData("POST", "/api/auth/logout")]
    [InlineData("POST", "/api/auth/refresh")]
    [InlineData("POST", "/api/auth/change-password")]
    [InlineData("POST", "/api/orders")]
    [InlineData("POST", "/api/inventory")]
    [InlineData("POST", "/api/users")]
    [InlineData("PUT", "/api/shop-settings")]
    [InlineData("POST", "/api/push/subscriptions")]
    [InlineData("POST", "/hubs/notifications/negotiate")]
    [InlineData("GET", "/hubs/notifications")]
    public async Task TheSession_IsRefused_ByName(string method, string path)
    {
        var (support, _, _) = await NewSessionAsync();

        var response = await support.SendAsync(new HttpRequestMessage(new HttpMethod(method), path) { Content = JsonContent.Create(new { }) });

        (await CodeOfAsync(response, HttpStatusCode.Forbidden)).Should().Be("support_read_only");
    }

    [Fact]
    public async Task ARefusedWrite_ChangesNothing()
    {
        var (support, tenant, _) = await NewSessionAsync();
        var item = await Factory.AddItemAsync(tenant.Id, "Coffee", 50m, 7);

        (await support.DeleteAsync($"/api/inventory/{item.Id}")).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await support.PostAsJsonAsync("/api/users", new { email = "new@shop.test", name = "New", password = "Some-Pass-1234", role = "Owner" })).StatusCode.Should().Be(HttpStatusCode.Forbidden);

        await Factory.WithDbAsync(async db =>
        {
            (await db.InventoryItems.CountAsync(i => i.Id == item.Id)).Should().Be(1);
            (await db.Users.CountAsync(u => u.TenantId == tenant.Id)).Should().Be(1);
        });
    }

    [Fact]
    public async Task SomeoneWhoHoldsASupportToken_CanStillSignInAsThemselves()
    {
        var (support, tenant, _) = await NewSessionAsync();

        var response = await support.PostAsJsonAsync("/api/auth/login", new { tenantId = tenant.Id, email = tenant.OwnerEmail, password = ApiFactory.Password });

        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        (await response.Content.ReadFromJsonAsync<AuthResponseDto>(ApiFactory.Json))!.User.IsSupport.Should().BeFalse();
    }

    [Fact]
    public async Task AUsersOwnToken_IsNotASupportSession()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var owner = await Factory.SignInAsync(tenant.OwnerEmail, tenant.Id);

        (await owner.GetFromJsonAsync<UserDto>("/api/auth/me", ApiFactory.Json))!.IsSupport.Should().BeFalse();
        (await owner.PostAsJsonAsync("/api/inventory", new { name = "Tea", price = 20, quantity = 1 })).StatusCode.Should().NotBe(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task TheShop_SeesWhoAskedAndWhen_InItsAuditLog()
    {
        var (_, tenant, _) = await NewSessionAsync();
        var owner = await Factory.SignInAsync(tenant.OwnerEmail, tenant.Id);

        var log = await owner.GetStringAsync("/api/audit-logs");

        // That the provider looked and why. Who it was there is the provider's to know.
        log.Should().Contain("SupportSession").And.Contain("The owner asked why a report is empty").And.NotContain(Actor);
        await Factory.WithDbAsync(async db =>
        {
            var rows = await db.AuditLogs.Where(a => a.TenantId == tenant.Id && a.EntityType == nameof(SupportSession)).OrderBy(a => a.CreatedAt).ToListAsync();
            rows.Select(r => r.Action).Should().Equal(AuditAction.Created, AuditAction.Updated);
            rows.Should().OnlyContain(r => r.Actor == Actor && r.UserId == Guid.Empty);
            rows[1].Changes.Should().Contain("usedAt").And.Contain("sessionExpiresAt");
        });
    }

    [Fact]
    public async Task TwoRequestsWithOneLink_StartOneSession()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var token = await NewTokenAsync(platform, tenant.Id);
        var clients = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Factory.AnonymousAsync()));

        var responses = await Task.WhenAll(clients.Select(c => StartAsync(c, token)));

        responses.Count(r => r.StatusCode == HttpStatusCode.OK).Should().BeLessThanOrEqualTo(1 + (Factory is PostgresApiFactory ? 0 : 5));
        await Factory.WithDbAsync(async db =>
            (await db.AuditLogs.CountAsync(a => a.TenantId == tenant.Id && a.EntityType == nameof(SupportSession) && a.Action == AuditAction.Updated))
                .Should().Be(responses.Count(r => r.StatusCode == HttpStatusCode.OK)));
    }
}

public class SupportAccessEnforcedTests : SupportTestsBase, IClassFixture<EnforcedSupportApiFactory>
{
    public SupportAccessEnforcedTests(EnforcedSupportApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task AShopThatMayNotBeSignedInTo_IsRefused_AndTheLinkIsNotSpent()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var token = await NewTokenAsync(platform, tenant.Id);
        var client = await Factory.AnonymousAsync();

        (await CodeOfAsync(await StartAsync(client, token), HttpStatusCode.Forbidden)).Should().Be("subscription_inactive");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1));
        (await StartAsync(client, token)).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
