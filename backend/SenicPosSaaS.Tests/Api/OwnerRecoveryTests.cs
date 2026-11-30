using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.DTOs.Subscription;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Infrastructure.Repositories;
using static SenicPosSaaS.Tests.Api.PlatformCalls;

namespace SenicPosSaaS.Tests.Api;

/// <summary>Which addresses a recovery link may be built from.</summary>
public class OwnerRecoverySettingsTests
{
    [Theory]
    [InlineData("https://pos.example.com", "https://pos.example.com/auth/recovery")]
    [InlineData(" https://pos.example.com/ ", "https://pos.example.com/auth/recovery")]
    [InlineData("HTTPS://POS.Example.com:8443", "https://pos.example.com:8443/auth/recovery")]
    public void ThePublicHttpsRoot_IsAccepted(string publicUrl, string page) =>
        OwnerRecoverySettings.BuildPageUrl(publicUrl).Should().Be(page);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("pos.example.com")]
    [InlineData("/auth")]
    [InlineData("http://pos.example.com")]
    [InlineData("ftp://pos.example.com")]
    [InlineData("https://localhost")]
    [InlineData("https://app.localhost")]
    [InlineData("https://posserver")]
    [InlineData("https://pos.local")]
    [InlineData("https://pos.internal")]
    [InlineData("https://127.0.0.1")]
    [InlineData("https://192.168.1.10")]
    [InlineData("https://203.0.113.5")]
    [InlineData("https://[::1]")]
    [InlineData("https://user:secret@pos.example.com")]
    [InlineData("https://pos.example.com/app")]
    [InlineData("https://pos.example.com/?a=b")]
    [InlineData("https://pos.example.com/#a")]
    [InlineData("https://pos.example.com.")]
    public void AnythingElse_IsNot(string? publicUrl) =>
        OwnerRecoverySettings.BuildPageUrl(publicUrl).Should().BeNull();
}

public abstract class OwnerRecoveryTestsBase
{
    protected const string NewPassword = "Brand-New-Pass-9";

    protected readonly ApiFactory Factory;

    protected OwnerRecoveryTestsBase(ApiFactory factory)
    {
        Factory = factory;
    }

    protected static async Task<string> CodeOfAsync(HttpResponseMessage response, HttpStatusCode expected)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()!;
    }

    protected static object Request(Guid ownerId, Guid? requestId = null, string reason = "The owner called and was identified") =>
        new { requestId = requestId ?? Guid.NewGuid(), ownerId, reason };

    protected static Task<HttpResponseMessage> AskAsync(HttpClient platform, Guid tenantId, object request) =>
        platform.PostAsJsonAsync($"{V1}/tenants/{tenantId}/owner-recovery", request);

    protected static async Task<Guid> OwnerIdAsync(HttpClient platform, NewTenant tenant) =>
        (await platform.GetFromJsonAsync<RecoverableOwnerListDto>($"{V1}/tenants/{tenant.Id}/owners"))!.Items.Single(o => o.Email == tenant.OwnerEmail).Id;

    /// <summary>Asks for a link and returns the token in it.</summary>
    protected static async Task<string> NewTokenAsync(HttpClient platform, Guid tenantId, Guid ownerId)
    {
        var response = await AskAsync(platform, tenantId, Request(ownerId));
        response.StatusCode.Should().Be(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return TokenOf((await response.Content.ReadFromJsonAsync<OwnerRecoveryLinkDto>())!);
    }

    protected static string TokenOf(OwnerRecoveryLinkDto link)
    {
        const string prefix = "https://pos.example.com/auth/recovery#token=";
        link.RecoveryUrl.Should().StartWith(prefix);
        return link.RecoveryUrl[prefix.Length..];
    }

    protected static Task<HttpResponseMessage> CheckAsync(HttpClient client, string token) =>
        client.PostAsJsonAsync("/api/auth/owner-recovery/check", new { token });

    protected static Task<HttpResponseMessage> CompleteAsync(HttpClient client, string token, string newPassword = NewPassword) =>
        client.PostAsJsonAsync("/api/auth/owner-recovery/complete", new { token, newPassword });

    protected static Task<HttpResponseMessage> LoginAsync(HttpClient client, NewTenant tenant, string password) =>
        client.PostAsJsonAsync("/api/auth/login", new { tenantId = tenant.Id, email = tenant.OwnerEmail, password });

    protected async Task<(HttpClient Platform, NewTenant Tenant, Guid OwnerId)> NewShopAsync()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        return (platform, tenant, await OwnerIdAsync(platform, tenant));
    }
}

public class OwnerRecoveryApiTests : OwnerRecoveryTestsBase, IClassFixture<ApiFactory>
{
    public OwnerRecoveryApiTests(ApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task Capabilities_SayOwnerRecoveryIsSupported_AndImpersonationIsNot()
    {
        var capabilities = await (await Factory.PlatformAsync()).GetFromJsonAsync<JsonElement>($"{V1}/capabilities");

        capabilities.GetProperty("supportsOwnerRecovery").GetBoolean().Should().BeTrue();
        capabilities.GetProperty("supportsImpersonation").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task Owners_AreTheTenantsActiveOwnersOnly()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var second = await Factory.AddUserAsync(tenant.Id, $"second-{Guid.NewGuid():N}@shop.test", UserRole.Owner);
        await Factory.AddUserAsync(tenant.Id, $"left-{Guid.NewGuid():N}@shop.test", UserRole.Owner, isActive: false);
        await Factory.AddUserAsync(tenant.Id, $"admin-{Guid.NewGuid():N}@shop.test", UserRole.Admin);
        await Factory.AddUserAsync(tenant.Id, $"cashier-{Guid.NewGuid():N}@shop.test", UserRole.Cashier);

        var owners = await platform.GetFromJsonAsync<JsonElement>($"{V1}/tenants/{tenant.Id}/owners");

        var items = owners.GetProperty("items").EnumerateArray().ToList();
        items.Select(o => o.GetProperty("id").GetGuid()).Should().Equal(ownerId, second.Id);
        items[0].EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("id", "displayName", "email");
        items[0].GetProperty("displayName").GetString().Should().Be("First Owner");
        items[0].GetProperty("email").GetString().Should().Be(tenant.OwnerEmail);

        (await CodeOfAsync(await platform.GetAsync($"{V1}/tenants/{Guid.NewGuid()}/owners"), HttpStatusCode.NotFound)).Should().Be("tenant_not_found");
    }

    [Fact]
    public async Task ATenantWithoutAnActiveOwner_HasAnEmptyList()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        await Factory.WithDbAsync(async db =>
        {
            (await db.Users.SingleAsync(u => u.Id == ownerId)).IsActive = false;
            await db.SaveChangesAsync();
        });

        (await platform.GetFromJsonAsync<RecoverableOwnerListDto>($"{V1}/tenants/{tenant.Id}/owners"))!.Items.Should().BeEmpty();
        (await CodeOfAsync(await AskAsync(platform, tenant.Id, Request(ownerId)), HttpStatusCode.NotFound)).Should().Be("owner_not_found");
    }

    [Fact]
    public async Task BothOperations_AreBehindTheGate()
    {
        var (_, tenant, ownerId) = await NewShopAsync();
        foreach (var (caller, expected) in new[]
                 {
                     (await Factory.PlatformAsync(key: "wrong"), HttpStatusCode.Unauthorized),
                     (await Factory.PlatformAsync(key: null), HttpStatusCode.Unauthorized),
                     (await Factory.PlatformAsync(port: ApiFactory.PublicPort), HttpStatusCode.NotFound),
                     (await Factory.PlatformAsync(address: "172.30.0.11"), HttpStatusCode.NotFound),
                     (await Factory.SignInAsync(tenant.OwnerEmail, tenant.Id), HttpStatusCode.NotFound)
                 })
        {
            (await caller.GetAsync($"{V1}/tenants/{tenant.Id}/owners")).StatusCode.Should().Be(expected);
            (await AskAsync(caller, tenant.Id, Request(ownerId))).StatusCode.Should().Be(expected);
        }
        await Factory.WithDbAsync(async db => (await db.OwnerRecoveries.AnyAsync(r => r.TenantId == tenant.Id)).Should().BeFalse());
    }

    [Fact]
    public async Task ALink_IsGivenOnce_LastsThirtyMinutes_AndOnlyItsHashIsStored()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var requestId = Guid.NewGuid();

        var response = await AskAsync(platform, tenant.Id, Request(ownerId, requestId, "Identified by phone"));

        response.StatusCode.Should().Be(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        response.Headers.CacheControl!.NoStore.Should().BeTrue();
        var raw = await response.Content.ReadAsStringAsync();
        JsonDocument.Parse(raw).RootElement.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("recoveryUrl", "expiresAt");
        var link = JsonSerializer.Deserialize<OwnerRecoveryLinkDto>(raw, ApiFactory.Json)!;
        var token = TokenOf(link);
        token.Should().MatchRegex("^[A-Za-z0-9_-]{43}$", "256 random bits");
        link.ExpiresAt.Should().BeCloseTo(DateTime.UtcNow.AddMinutes(30), TimeSpan.FromMinutes(1));

        await Factory.WithDbAsync(async db =>
        {
            var stored = await db.OwnerRecoveries.AsNoTracking().SingleAsync(r => r.RequestId == requestId);
            (stored.TenantId, stored.UserId, stored.Reason, stored.CreatedBy).Should().Be((tenant.Id, ownerId, "Identified by phone", "admin@platform.test"));
            stored.TokenHash.Should().Be(SecretToken.Hash(token));
            stored.ExpiresAt.Should().Be(link.ExpiresAt, "the answer says what is stored");
            JsonSerializer.Serialize(stored).Should().NotContain(token);
            (await db.AuditLogs.AsNoTracking().Where(a => a.TenantId == tenant.Id).ToListAsync())
                .Should().OnlyContain(a => !a.Changes.Contains(token) && !a.EntityLabel.Contains(token));
        });

        // Sent again, for whoever: no second link, and the first one still works.
        (await CodeOfAsync(await AskAsync(platform, tenant.Id, Request(ownerId, requestId)), HttpStatusCode.Conflict)).Should().Be("recovery_already_requested");
        var (_, other, otherOwner) = await NewShopAsync();
        (await CodeOfAsync(await AskAsync(platform, other.Id, Request(otherOwner, requestId)), HttpStatusCode.Conflict)).Should().Be("recovery_already_requested");
        (await CheckAsync(await Factory.AnonymousAsync(), token)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task AnInvalidRequest_AnUnknownTenant_AndAnyoneWhoIsNotAnOwnerOfIt_AreRefused()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var (_, other, otherOwnerId) = await NewShopAsync();
        var cashier = await Factory.AddUserAsync(tenant.Id, $"cashier-{Guid.NewGuid():N}@shop.test", UserRole.Cashier);
        async Task<string> RefusedAsync(object request, HttpStatusCode expected, Guid? tenantId = null) =>
            await CodeOfAsync(await AskAsync(platform, tenantId ?? tenant.Id, request), expected);

        (await RefusedAsync(new { ownerId, reason = "x" }, HttpStatusCode.BadRequest)).Should().Be("invalid_request", "requestId is required");
        (await RefusedAsync(new { requestId = Guid.NewGuid(), reason = "x" }, HttpStatusCode.BadRequest)).Should().Be("invalid_request", "ownerId is required");
        (await RefusedAsync(new { requestId = "not-a-uuid", ownerId, reason = "x" }, HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await RefusedAsync(new { requestId = Guid.Empty, ownerId, reason = "x" }, HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await RefusedAsync(new { requestId = Guid.NewGuid(), ownerId }, HttpStatusCode.BadRequest)).Should().Be("invalid_request", "reason is required");
        (await RefusedAsync(new { requestId = Guid.NewGuid(), ownerId, reason = (string?)null }, HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await RefusedAsync(Request(ownerId, reason: ""), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await RefusedAsync(Request(ownerId, reason: new string('x', 501)), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await RefusedAsync(Request(ownerId, reason: "a\0b"), HttpStatusCode.BadRequest)).Should().Be("invalid_request");

        (await RefusedAsync(Request(ownerId), HttpStatusCode.NotFound, Guid.NewGuid())).Should().Be("tenant_not_found");
        (await RefusedAsync(Request(Guid.NewGuid()), HttpStatusCode.NotFound)).Should().Be("owner_not_found");
        (await RefusedAsync(Request(cashier.Id), HttpStatusCode.NotFound)).Should().Be("owner_not_found");
        (await RefusedAsync(Request(otherOwnerId), HttpStatusCode.NotFound)).Should().Be("owner_not_found", "an owner of another shop");
        (await RefusedAsync(Request(ownerId), HttpStatusCode.NotFound, other.Id)).Should().Be("owner_not_found");

        (await AskAsync(platform, tenant.Id, Request(ownerId, reason: new string('x', 500)))).StatusCode.Should().Be(HttpStatusCode.Created);
    }

    [Fact]
    public async Task TheLink_SetsANewPassword_EndsEverySession_AndLiftsTheLock_WithoutSigningIn()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var colleague = await Factory.AddUserAsync(tenant.Id, $"second-{Guid.NewGuid():N}@shop.test", UserRole.Owner);
        var ownersTill = await Factory.AnonymousAsync();
        (await LoginAsync(ownersTill, tenant, ApiFactory.Password)).StatusCode.Should().Be(HttpStatusCode.OK);
        var ownersPhone = await Factory.AnonymousAsync();
        (await LoginAsync(ownersPhone, tenant, ApiFactory.Password)).StatusCode.Should().Be(HttpStatusCode.OK);
        var colleaguesTill = await Factory.SignInAsync(colleague.Email, tenant.Id);
        for (var attempt = 0; attempt < 5; attempt++)
            await LoginAsync(await Factory.AnonymousAsync(), tenant, "forgotten");
        (await LoginAsync(await Factory.AnonymousAsync(), tenant, ApiFactory.Password)).StatusCode.Should().Be(HttpStatusCode.TooManyRequests);

        var token = await NewTokenAsync(platform, tenant.Id, ownerId);
        var visitor = await Factory.AnonymousAsync();
        var check = await CheckAsync(visitor, token);
        check.Headers.CacheControl!.NoStore.Should().BeTrue();
        var account = (await check.Content.ReadFromJsonAsync<RecoveryAccountDto>())!;
        (account.ShopName, account.Name, account.Email).Should().Be(("Platform Shop", "First Owner", tenant.OwnerEmail));
        var completed = await CompleteAsync(visitor, token);

        completed.StatusCode.Should().Be(HttpStatusCode.OK, await completed.Content.ReadAsStringAsync());
        completed.Headers.CacheControl!.NoStore.Should().BeTrue();
        completed.Headers.Contains("Set-Cookie").Should().BeFalse("nobody is signed in by it");
        var answer = (await completed.Content.ReadFromJsonAsync<RecoveryCompletedDto>())!;
        answer.Email.Should().Be(tenant.OwnerEmail);

        // The answer is what to sign in with; the old password and every old session are over.
        (await visitor.PostAsJsonAsync("/api/auth/login", new { tenantId = answer.ShopCode, email = answer.Email, password = ApiFactory.Password }))
            .StatusCode.Should().Be(HttpStatusCode.Unauthorized, "the lock is lifted, but the old password no longer works");
        (await visitor.PostAsJsonAsync("/api/auth/login", new { tenantId = answer.ShopCode, email = answer.Email, password = NewPassword }))
            .StatusCode.Should().Be(HttpStatusCode.OK);
        (await visitor.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK, "the new session works as usual");
        (await ownersTill.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await ownersPhone.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await colleaguesTill.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK, "only the recovered owner is signed out");
    }

    [Fact]
    public async Task EveryTokenThatCannotBeUsed_GetsTheSameAnswer()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var client = await Factory.AnonymousAsync();
        async Task<string> AnswerAsync(Task<HttpResponseMessage> call)
        {
            var response = await call;
            response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
            var problem = (await response.Content.ReadFromJsonAsync<Dictionary<string, JsonElement>>())!;
            problem.Remove("traceId");
            return JsonSerializer.Serialize(problem);
        }
        async Task ChangeAsync(Func<Infrastructure.Data.ApplicationDbContext, Task> change) =>
            await Factory.WithDbAsync(async db =>
            {
                await change(db);
                await db.SaveChangesAsync();
            });

        var unknown = await AnswerAsync(CheckAsync(client, SecretToken.NewForUrl()));
        unknown.Should().Contain("recovery_link_invalid");
        async Task SameForBothAsync(string token, string why)
        {
            (await AnswerAsync(CheckAsync(client, token))).Should().Be(unknown, why);
            (await AnswerAsync(CompleteAsync(client, token))).Should().Be(unknown, why);
        }
        await SameForBothAsync("x", "not a token");

        var replaced = await NewTokenAsync(platform, tenant.Id, ownerId);
        var newer = await NewTokenAsync(platform, tenant.Id, ownerId);
        await SameForBothAsync(replaced, "replaced by a newer link");

        await ChangeAsync(async db => (await db.OwnerRecoveries.SingleAsync(r => r.TokenHash == SecretToken.Hash(newer))).ExpiresAt = DateTime.UtcNow.AddSeconds(-1));
        await SameForBothAsync(newer, "expired");

        var demoted = await NewTokenAsync(platform, tenant.Id, ownerId);
        await ChangeAsync(async db => (await db.Users.SingleAsync(u => u.Id == ownerId)).Role = UserRole.Cashier);
        await SameForBothAsync(demoted, "no longer an owner");

        await ChangeAsync(async db =>
        {
            var user = await db.Users.SingleAsync(u => u.Id == ownerId);
            (user.Role, user.IsActive) = (UserRole.Owner, false);
        });
        await SameForBothAsync(demoted, "switched off");

        await ChangeAsync(async db => (await db.Users.SingleAsync(u => u.Id == ownerId)).IsActive = true);
        (await CompleteAsync(client, demoted)).StatusCode.Should().Be(HttpStatusCode.OK, "nothing above spent it");
        await SameForBothAsync(demoted, "used");

        (await LoginAsync(client, tenant, NewPassword)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task ANewLink_ReplacesOnlyTheSameOwnersLinks()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var colleague = await Factory.AddUserAsync(tenant.Id, $"second-{Guid.NewGuid():N}@shop.test", UserRole.Owner);
        var client = await Factory.AnonymousAsync();

        var colleagues = await NewTokenAsync(platform, tenant.Id, colleague.Id);
        await NewTokenAsync(platform, tenant.Id, ownerId);

        (await CheckAsync(client, colleagues)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("short")]
    [InlineData("")]
    [InlineData(null)]
    public async Task TheUsualPasswordRulesApply_AndARefusedPasswordDoesNotSpendTheLink(string? password)
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var token = await NewTokenAsync(platform, tenant.Id, ownerId);
        var client = await Factory.AnonymousAsync();

        (await CompleteAsync(client, token, password!)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await CompleteAsync(client, token, new string('x', PasswordRules.MaximumLength + 1))).StatusCode.Should().Be(HttpStatusCode.BadRequest);

        (await CompleteAsync(client, token)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task TheLinkWorks_InABrowserSignedInToAnotherShop()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var token = await NewTokenAsync(platform, tenant.Id, ownerId);
        var elsewhere = await Factory.SignInAsync("owner@a.test");

        (await CheckAsync(elsewhere, token)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await CompleteAsync(elsewhere, token)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task TheShop_SeesTheRequestAndItsUse_InItsHistory()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var token = await NewTokenAsync(platform, tenant.Id, ownerId);
        var client = await Factory.AnonymousAsync();
        (await CompleteAsync(client, token)).StatusCode.Should().Be(HttpStatusCode.OK);
        var login = await LoginAsync(client, tenant, NewPassword);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", (await login.Content.ReadFromJsonAsync<AuthResponseDto>(ApiFactory.Json))!.AccessToken);

        var page = (await client.GetFromJsonAsync<AuditLogPageDto>("/api/audit-logs?entityType=OwnerRecovery", ApiFactory.Json))!;

        page.Items.Select(a => a.Action).Should().Equal(AuditAction.Updated, AuditAction.Created);
        page.Items.Should().OnlyContain(a => a.ByPlatform && a.UserId == Guid.Empty && a.EntityLabel == tenant.OwnerEmail);
        page.Items.Select(a => a.EntityId).Distinct().Should().ContainSingle();
        page.Items[1].Changes.GetProperty("reason").GetProperty("new").GetString().Should().Be("The owner called and was identified");
        page.Items[1].Changes.TryGetProperty("expiresAt", out _).Should().BeTrue();
        page.Items[0].Changes.GetProperty("passwordHash").GetProperty("new").GetString().Should().Be("***");
        await Factory.WithDbAsync(async db =>
            (await db.AuditLogs.Where(a => a.TenantId == tenant.Id && a.EntityType == "OwnerRecovery").Select(a => a.Actor).ToListAsync())
                .Should().Equal("admin@platform.test", "admin@platform.test"));
    }
}

[Trait("Category", "Postgres")]
public class OwnerRecoveryPostgresTests : OwnerRecoveryApiTests, IClassFixture<PostgresApiFactory>
{
    public OwnerRecoveryPostgresTests(PostgresApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task ATokenUsedManyTimesAtOnce_SetsOnePassword()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var token = await NewTokenAsync(platform, tenant.Id, ownerId);
        var client = await Factory.AnonymousAsync();
        var passwords = Enumerable.Range(0, 8).Select(i => $"Simultaneous-Pass-{i}").ToList();

        var responses = await Task.WhenAll(passwords.Select(password => CompleteAsync(client, token, password)));

        responses.Count(r => r.StatusCode == HttpStatusCode.OK).Should().Be(1);
        responses.Count(r => r.StatusCode == HttpStatusCode.BadRequest).Should().Be(passwords.Count - 1);
        var winner = passwords[Array.FindIndex(responses, r => r.StatusCode == HttpStatusCode.OK)];
        (await LoginAsync(client, tenant, winner)).StatusCode.Should().Be(HttpStatusCode.OK);
        await Factory.WithDbAsync(async db =>
            (await db.AuditLogs.CountAsync(a => a.TenantId == tenant.Id && a.EntityType == "OwnerRecovery" && a.Action == AuditAction.Updated)).Should().Be(1));
    }

    [Fact]
    public async Task LinksAskedForAtOnce_LeaveOneThatWorks_AndARepeatedRequestMakesOne()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var client = await Factory.AnonymousAsync();

        var tokens = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => NewTokenAsync(platform, tenant.Id, ownerId)));
        var usable = await Task.WhenAll(tokens.Select(token => CheckAsync(client, token)));
        usable.Count(r => r.StatusCode == HttpStatusCode.OK).Should().Be(1);

        // The same request id at once, for two owners, whose locks are not the same.
        var colleague = await Factory.AddUserAsync(tenant.Id, $"second-{Guid.NewGuid():N}@shop.test", UserRole.Owner);
        var requestId = Guid.NewGuid();
        var answers = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => AskAsync(platform, tenant.Id, Request(i % 2 == 0 ? ownerId : colleague.Id, requestId))));
        answers.Count(r => r.StatusCode == HttpStatusCode.Created).Should().Be(1);
        foreach (var refused in answers.Where(r => r.StatusCode != HttpStatusCode.Created))
            (await CodeOfAsync(refused, HttpStatusCode.Conflict)).Should().Be("recovery_already_requested");
    }

    [Fact]
    public async Task SignInsAndRefreshesUnderWayDuringTheRecovery_LeaveNoSessionBehind()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var token = await NewTokenAsync(platform, tenant.Id, ownerId);
        var sessions = new List<HttpClient>();
        for (var i = 0; i < 4; i++)
        {
            var session = await Factory.AnonymousAsync();
            (await LoginAsync(session, tenant, ApiFactory.Password)).StatusCode.Should().Be(HttpStatusCode.OK);
            sessions.Add(session);
        }
        var lateSignIns = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Factory.AnonymousAsync()));

        // Hold the owner's lock, as a recovery does, so that the sign-ins and refreshes get all
        // the way to the moment of saving a session, and then let the recovery go first.
        using (var scope = Factory.Services.CreateScope())
        {
            var tenantLock = scope.ServiceProvider.GetRequiredService<Domain.Interfaces.ITenantLock>();
            var held = await tenantLock.AcquireAsync(ownerId, "sessions");
            var recovery = CompleteAsync(await Factory.AnonymousAsync(), token);
            await WaitForWaitersAsync(1);
            var late = lateSignIns.Select(c => LoginAsync(c, tenant, ApiFactory.Password))
                .Concat(sessions.Select(c => c.PostAsync("/api/auth/refresh", null))).ToList();
            await WaitForWaitersAsync(1 + late.Count);
            await held.DisposeAsync();

            (await recovery).StatusCode.Should().Be(HttpStatusCode.OK);
            (await Task.WhenAll(late)).Should().OnlyContain(r => r.StatusCode == HttpStatusCode.Unauthorized);
        }

        foreach (var client in sessions.Concat(lateSignIns))
            (await client.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        await Factory.WithDbAsync(async db =>
            (await db.RefreshTokens.CountAsync(t => t.UserId == ownerId && t.RevokedAt == null)).Should().Be(0));
    }

    /// <summary>Waits until that many requests are waiting for an advisory lock.</summary>
    private async Task WaitForWaitersAsync(int count)
    {
        var deadline = DateTime.UtcNow.AddSeconds(20);
        var waiting = 0;
        while (DateTime.UtcNow < deadline)
        {
            await Factory.WithDbAsync(async db => waiting = await db.Database
                .SqlQuery<int>($"""SELECT count(*)::int AS "Value" FROM pg_locks WHERE locktype = 'advisory' AND NOT granted""").SingleAsync());
            if (waiting >= count) return;
            await Task.Delay(50);
        }
        waiting.Should().BeGreaterThanOrEqualTo(count, "these requests should be waiting for the owner's lock");
    }
}

/// <summary>No address, or one a link must not be built from. The API starts all the same.</summary>
public class BadPublicUrlFactory : ApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder) =>
        builder.UseSetting("OwnerRecovery:PublicUrl", "http://localhost:8080");
}

public class NoPublicUrlFactory : ApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder) =>
        builder.UseSetting("OwnerRecovery:PublicUrl", "");
}

public class OwnerRecoveryNotConfiguredTests : IClassFixture<NoPublicUrlFactory>, IClassFixture<BadPublicUrlFactory>
{
    private readonly ApiFactory[] _factories;

    public OwnerRecoveryNotConfiguredTests(NoPublicUrlFactory none, BadPublicUrlFactory bad)
    {
        _factories = [none, bad];
    }

    [Fact]
    public async Task WithoutAValidPublicAddress_NoLinkIsMade_AndEverythingElseWorks()
    {
        foreach (var factory in _factories)
        {
            var platform = await factory.PlatformAsync();
            var tenant = await platform.CreateTenantAsync();
            var owners = (await platform.GetFromJsonAsync<RecoverableOwnerListDto>($"{V1}/tenants/{tenant.Id}/owners"))!;

            var response = await platform.PostAsJsonAsync($"{V1}/tenants/{tenant.Id}/owner-recovery",
                new { requestId = Guid.NewGuid(), ownerId = owners.Items.Single().Id, reason = "x" });

            response.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
            response.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
            (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString().Should().Be("recovery_not_configured");
            await factory.WithDbAsync(async db => (await db.OwnerRecoveries.AnyAsync()).Should().BeFalse());
            (await factory.SignInAsync(tenant.OwnerEmail, tenant.Id)).Should().NotBeNull();
        }
    }
}

public class StrictRecoveryFactory : ApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder)
    {
        builder.UseSetting("OwnerRecovery:RequestsPerMinutePerIp", "4");
        builder.UseSetting("OwnerRecovery:LinkMinutes", "7");
    }
}

public class OwnerRecoveryLimitsTests : OwnerRecoveryTestsBase, IClassFixture<StrictRecoveryFactory>
{
    public OwnerRecoveryLimitsTests(StrictRecoveryFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task TheLifetimeCanBeConfigured_AndAFloodOfGuessesIsCutOff_WithoutStoppingSignIns()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var link = (await (await AskAsync(platform, tenant.Id, Request(ownerId))).Content.ReadFromJsonAsync<OwnerRecoveryLinkDto>())!;
        link.ExpiresAt.Should().BeCloseTo(DateTime.UtcNow.AddMinutes(7), TimeSpan.FromMinutes(1));

        var client = await Factory.AnonymousAsync();
        var statuses = new List<HttpStatusCode>();
        for (var i = 0; i < 3; i++)
        {
            statuses.Add((await CheckAsync(client, $"guess-{i}")).StatusCode);
            statuses.Add((await CompleteAsync(client, $"guess-{i}")).StatusCode);
        }

        statuses.Take(4).Should().OnlyContain(s => s == HttpStatusCode.BadRequest);
        statuses.Skip(4).Should().OnlyContain(s => s == HttpStatusCode.TooManyRequests, "both endpoints share the limit");
        (await LoginAsync(client, tenant, ApiFactory.Password)).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}

public class OwnerRecoveryOfABlockedShopTests : OwnerRecoveryTestsBase, IClassFixture<EnforcedApiFactory>
{
    public OwnerRecoveryOfABlockedShopTests(EnforcedApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task ANewPassword_DoesNotUnblockTheShop_NorChangeItsPlan()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var before = await platform.PutEntitlementAsync(tenant.Id, Entitlement(5, "Suspended"));
        var client = await Factory.AnonymousAsync();

        (await CompleteAsync(client, await NewTokenAsync(platform, tenant.Id, ownerId))).StatusCode.Should().Be(HttpStatusCode.OK);

        (await CodeOfAsync(await LoginAsync(client, tenant, NewPassword), HttpStatusCode.Forbidden)).Should().Be("subscription_inactive");
        (await platform.GetFromJsonAsync<TenantStateDto>($"{V1}/tenants/{tenant.Id}", ApiFactory.Json))!.Entitlement.Should().BeEquivalentTo(before);

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(6));
        (await LoginAsync(client, tenant, NewPassword)).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}

/// <summary>Keeps everything the API logs, at every level.</summary>
public class LogCapturingFactory : ApiFactory
{
    private sealed class Capture(ConcurrentQueue<string> lines) : ILoggerProvider, ILogger
    {
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull
        {
            lines.Enqueue(state.ToString() ?? string.Empty);
            return null;
        }
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            lines.Enqueue($"{formatter(state, exception)} {exception}");
        public void Dispose()
        {
        }
    }

    public ConcurrentQueue<string> Lines { get; } = new();

    protected override void ConfigureTestServices(IServiceCollection services) =>
        services.Replace(ServiceDescriptor.Singleton<ILoggerFactory>(_ =>
            LoggerFactory.Create(logging => logging.SetMinimumLevel(LogLevel.Trace).AddProvider(new Capture(Lines)))));
}

public class OwnerRecoveryLogTests : OwnerRecoveryTestsBase, IClassFixture<LogCapturingFactory>
{
    private readonly LogCapturingFactory _factory;

    public OwnerRecoveryLogTests(LogCapturingFactory factory) : base(factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task NeitherTheTokenNorThePassword_IsEverLogged()
    {
        var (platform, tenant, ownerId) = await NewShopAsync();
        var token = await NewTokenAsync(platform, tenant.Id, ownerId);
        var client = await Factory.AnonymousAsync();

        await CheckAsync(client, token);
        await CompleteAsync(client, token, "short");
        (await CompleteAsync(client, token)).StatusCode.Should().Be(HttpStatusCode.OK);
        await CompleteAsync(client, token);
        // What goes into the wrong field is not logged either.
        await client.PostAsJsonAsync("/api/auth/login", new { tenantId = NewPassword, email = tenant.OwnerEmail, password = "x" });

        _factory.Lines.Should().Contain(line => line.Contains("Recovery link made for owner"), "the capture works");
        _factory.Lines.Should().Contain(line => line.Contains("Failed login"));
        _factory.Lines.Should().NotContain(line => line.Contains(token) || line.Contains(NewPassword) || line.Contains("#token="));
    }
}
