using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using SenicPosSaaS.Application.DTOs.Announcement;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using static SenicPosSaaS.Tests.Api.PlatformCalls;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// The announcements of the tenants platform (product-integration.v1.yaml, /announcements):
/// how the platform puts and withdraws them, and what a shop's users are shown. Tests share one
/// database, so each one looks only at the announcements it made.
/// </summary>
public class AnnouncementApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public AnnouncementApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<T>(ApiFactory.Json))!;
    }

    private static async Task<string> CodeOfAsync(HttpResponseMessage response, HttpStatusCode expected)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()!;
    }

    private static async Task<List<AnnouncementDto>> HeldAsync(HttpClient platform) =>
        (await ReadAsync<AnnouncementListDto>(await platform.GetAsync($"{V1}/announcements"))).Items;

    private static async Task<List<Guid>> HeldIdsAsync(HttpClient platform) =>
        (await HeldAsync(platform)).Select(a => a.Id!.Value).ToList();

    /// <summary>What the shop of <paramref name="user"/> is shown now.</summary>
    private static async Task<List<ActiveAnnouncementDto>> ShownAsync(HttpClient user) =>
        await ReadAsync<List<ActiveAnnouncementDto>>(await user.GetAsync("/api/announcements"));

    private static async Task<List<Guid>> ShownIdsAsync(HttpClient user) =>
        (await ShownAsync(user)).Select(a => a.Id).ToList();

    /// <summary>A plan code no other test uses.</summary>
    private static string NewPlanCode() => $"plan-{Guid.NewGuid():N}"[..20];

    /// <summary>A tenant made by the platform, on <paramref name="planCode"/> (none when null), and its signed-in owner.</summary>
    private async Task<(NewTenant Tenant, HttpClient Owner)> TenantOnPlanAsync(HttpClient platform, string? planCode)
    {
        var tenant = await platform.CreateTenantAsync();
        if (planCode != null)
            await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, planCode: planCode));
        return (tenant, await _factory.SignInAsync(tenant.OwnerEmail, tenant.Id));
    }

    // ---------- What the platform does ----------

    [Theory]
    [InlineData("GET")]
    [InlineData("PUT")]
    [InlineData("DELETE")]
    public async Task TheGateOfTheIntegrationApi_GuardsTheAnnouncementsToo(string method)
    {
        var id = Guid.NewGuid();
        Task<HttpResponseMessage> Send(HttpClient client) => method switch
        {
            "GET" => client.GetAsync($"{V1}/announcements"),
            "PUT" => client.SendAnnouncementAsync(id, Announcement(id)),
            _ => client.DeleteAsync($"{V1}/announcements/{id}")
        };

        (await Send(await _factory.PlatformAsync(port: ApiFactory.PublicPort))).StatusCode.Should().Be(HttpStatusCode.NotFound, "not on the public port");
        (await Send(await _factory.PlatformAsync(address: "172.30.0.11"))).StatusCode.Should().Be(HttpStatusCode.NotFound, "not from outside the allow-list");
        (await Send(await _factory.AnonymousAsync())).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await Send(await _factory.SignInAsync("owner@a.test"))).StatusCode.Should().Be(HttpStatusCode.NotFound, "a shop's user has no way in");
        (await CodeOfAsync(await Send(await _factory.PlatformAsync(key: null)), HttpStatusCode.Unauthorized)).Should().Be("invalid_platform_key");
        (await CodeOfAsync(await Send(await _factory.PlatformAsync(key: "not-the-key")), HttpStatusCode.Unauthorized)).Should().Be("invalid_platform_key");

        await _factory.WithDbAsync(async db => (await db.PlatformAnnouncements.AnyAsync(a => a.Id == id)).Should().BeFalse());
    }

    [Fact]
    public async Task AnAnnouncement_IsHeldAndListed_AsItWasSent()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        var someTenant = Guid.NewGuid();
        var body = new
        {
            id,
            version = 1,
            title = "ปิดปรับปรุงระบบ <b>คืนนี้</b>",
            message = "บรรทัดแรก\nบรรทัดที่สอง\n\n  <script>alert(1)</script> &amp;",
            severity = "Warning",
            // With an offset and 100 ns: held as the same instant in UTC, to the microsecond.
            startsAt = "2031-03-02T00:00:00.1234567+07:00",
            endsAt = "2031-03-03T00:00:00Z",
            audience = new { planCodes = new[] { "pro", "basic" }, tenantIds = new[] { someTenant } }
        };

        var response = await platform.SendAnnouncementAsync(id, body);

        var raw = await response.Content.ReadAsStringAsync();
        var held = await ReadAsync<AnnouncementDto>(response);
        held.Id.Should().Be(id);
        held.Version.Should().Be(1);
        held.Title.Should().Be(body.title);
        held.Message.Should().Be(body.message, "plain text is kept exactly, spaces and line breaks too");
        held.Severity.Should().Be(AnnouncementSeverity.Warning);
        held.StartsAt.Should().Be(new DateTime(2031, 3, 1, 17, 0, 0, DateTimeKind.Utc).AddTicks(1_234_560));
        held.EndsAt.Should().Be(new DateTime(2031, 3, 3, 0, 0, 0, DateTimeKind.Utc));
        held.Audience!.PlanCodes.Should().Equal("pro", "basic");
        held.Audience.TenantIds.Should().Equal(someTenant);
        raw.Should().Contain("\"severity\":\"Warning\"", "enums are strings")
            .And.Contain("\"startsAt\":\"2031-03-01T17:00:00.123456Z\"", "times are UTC");

        // Sent again, the answer is the same, and so is what the list holds.
        (await platform.PutAnnouncementAsync(id, body)).Should().BeEquivalentTo(held);
        (await HeldAsync(platform)).Single(a => a.Id == id).Should().BeEquivalentTo(held);
    }

    [Fact]
    public async Task AnAnnouncementWithoutAnEnd_IsHeldWithoutOne()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();

        var response = await platform.SendAnnouncementAsync(id, Announcement(id, endsAt: null));

        (await response.Content.ReadAsStringAsync()).Should().Contain("\"endsAt\":null");
        (await HeldAsync(platform)).Single(a => a.Id == id).EndsAt.Should().BeNull();
    }

    [Fact]
    public async Task TheHighestVersion_IsTheOneHeld_WhateverArrivesLater()
    {
        var platform = await _factory.PlatformAsync();
        var owner = await _factory.SignInAsync("owner@a.test");
        var id = Guid.NewGuid();

        (await platform.PutAnnouncementAsync(id, Announcement(id, 3, title: "three"))).Title.Should().Be("three");

        // The same version with another body, and lower versions: 200 with what is held, and nothing changes.
        (await platform.PutAnnouncementAsync(id, Announcement(id, 3, title: "three again", severity: "Critical"))).Should().Match<AnnouncementDto>(
            a => a.Version == 3 && a.Title == "three" && a.Severity == AnnouncementSeverity.Info);
        (await platform.PutAnnouncementAsync(id, Announcement(id, 2, title: "two"))).Should().Match<AnnouncementDto>(a => a.Version == 3 && a.Title == "three");
        (await platform.PutAnnouncementAsync(id, Announcement(id, 1, title: "one", endsAt: DateTime.UtcNow.AddDays(-1)))).Title.Should().Be("three");
        (await ShownAsync(owner)).Single(a => a.Id == id).Title.Should().Be("three");

        // A higher one replaces it, also when it skips numbers, and the shops see the edit.
        (await platform.PutAnnouncementAsync(id, Announcement(id, 7, title: "seven", severity: "Critical"))).Should().Match<AnnouncementDto>(
            a => a.Version == 7 && a.Title == "seven" && a.Severity == AnnouncementSeverity.Critical);
        (await HeldAsync(platform)).Single(a => a.Id == id).Version.Should().Be(7);
        (await ShownAsync(owner)).Single(a => a.Id == id).Should().Match<ActiveAnnouncementDto>(
            a => a.Version == 7 && a.Title == "seven" && a.Severity == AnnouncementSeverity.Critical);

        await _factory.WithDbAsync(async db =>
        {
            (await db.PlatformAnnouncements.CountAsync(a => a.Id == id)).Should().Be(1);
            (await db.AuditLogs.CountAsync(a => a.EntityId == id)).Should().Be(2, "only the two that changed something");
        });
    }

    [Fact]
    public async Task Withdrawing_IsIdempotent_AndAnUnknownIdAlsoAnswers204()
    {
        var platform = await _factory.PlatformAsync();
        var owner = await _factory.SignInAsync("owner@a.test");
        var id = Guid.NewGuid();
        var other = Guid.NewGuid();
        await platform.PutAnnouncementAsync(id, Announcement(id));
        await platform.PutAnnouncementAsync(other, Announcement(other));
        (await ShownIdsAsync(owner)).Should().Contain(id);

        (await platform.DeleteAsync($"{V1}/announcements/{id}")).StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await platform.DeleteAsync($"{V1}/announcements/{id}")).StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await platform.DeleteAsync($"{V1}/announcements/{Guid.NewGuid()}")).StatusCode.Should().Be(HttpStatusCode.NoContent);

        (await HeldIdsAsync(platform)).Should().NotContain(id).And.Contain(other, "only the one named is withdrawn");
        (await ShownIdsAsync(owner)).Should().NotContain(id).And.Contain(other);
        await _factory.WithDbAsync(async db =>
            (await db.AuditLogs.CountAsync(a => a.EntityId == id && a.Action == AuditAction.Deleted)).Should().Be(1, "withdrawing what is already gone records nothing"));
    }

    [Fact]
    public async Task ABodyOutsideTheContract_IsRefused_AndNothingIsStored()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        var now = DateTime.UtcNow;
        var nobody = new { planCodes = Array.Empty<string>(), tenantIds = Array.Empty<Guid>() };
        async Task RefusedAsync(object body, string because) =>
            (await CodeOfAsync(await platform.SendAnnouncementAsync(id, body), HttpStatusCode.BadRequest)).Should().Be("invalid_request", because);

        await RefusedAsync(Announcement(id, version: 0), "versions start at 1");
        await RefusedAsync(Announcement(id, title: ""), "a title is required");
        await RefusedAsync(new { id, version = 1, title = (string?)null, message = "m", severity = "Info", startsAt = now, audience = nobody }, "a title is not null");
        await RefusedAsync(new { id, version = 1, message = "m", severity = "Info", startsAt = now, audience = nobody }, "a title must be sent");
        await RefusedAsync(Announcement(id, title: new string('t', 201)), "a title has at most 200 characters");
        await RefusedAsync(Announcement(id, message: ""), "a message is required");
        await RefusedAsync(new { id, version = 1, title = "t", message = (string?)null, severity = "Info", startsAt = now, audience = nobody }, "a message is not null");
        await RefusedAsync(new { id, version = 1, title = "t", severity = "Info", startsAt = now, audience = nobody }, "a message must be sent");
        await RefusedAsync(Announcement(id, message: new string('m', 2001)), "a message has at most 2000 characters");
        await RefusedAsync(Announcement(id, severity: "Urgent"), "severity is Info, Warning or Critical");
        await RefusedAsync(new { id, version = 1, title = "t", message = "m", severity = 7, startsAt = now, audience = nobody }, "a number that is no severity");
        await RefusedAsync(new { id, version = 1, title = "t", message = "m", startsAt = now, audience = nobody }, "severity is required");
        await RefusedAsync(new { id, version = 1, title = "t", message = "m", severity = "Info", audience = nobody }, "startsAt is required");
        await RefusedAsync(new { id, version = 1, title = "t", message = "m", severity = "Info", startsAt = now }, "audience is required");
        await RefusedAsync(new { id, version = 1, title = "t", message = "m", severity = "Info", startsAt = now, audience = new { planCodes = Array.Empty<string>() } }, "both lists are required");
        await RefusedAsync(new { id, version = 1, title = "t", message = "m", severity = "Info", startsAt = now, audience = new { planCodes = new string?[] { null }, tenantIds = Array.Empty<Guid>() } }, "a plan code is a string");
        await RefusedAsync(Announcement(id, planCodes: [new string('p', 51)]), "a plan code has at most 50 characters");
        await RefusedAsync(Announcement(id, planCodes: Enumerable.Range(0, 101).Select(i => $"plan{i}").ToArray()), "at most 100 plan codes");
        await RefusedAsync(Announcement(id, tenantIds: Enumerable.Range(0, 1001).Select(_ => Guid.NewGuid()).ToArray()), "at most 1000 tenant ids");
        await RefusedAsync(new { id = "not-a-uuid", version = 1, title = "t", message = "m", severity = "Info", startsAt = now, audience = nobody }, "the id is a uuid");

        // The body is about the announcement of the path.
        await RefusedAsync(new { version = 1, title = "t", message = "m", severity = "Info", startsAt = now, audience = nobody }, "the id is required");
        await RefusedAsync(Announcement(Guid.NewGuid()), "the id in the body must be the one in the path");
        (await CodeOfAsync(await platform.SendAnnouncementAsync(Guid.Empty, Announcement(Guid.Empty)), HttpStatusCode.BadRequest)).Should().Be("invalid_request");

        (await HeldIdsAsync(platform)).Should().NotContain(new[] { id, Guid.Empty });

        // Right at every limit it is accepted.
        var atTheLimits = await platform.PutAnnouncementAsync(id, Announcement(id,
            title: new string('t', 200),
            message: new string('m', 2000),
            severity: "Critical",
            planCodes: Enumerable.Range(0, 100).Select(i => $"{i:D3}".PadRight(50, 'p')).ToArray(),
            tenantIds: Enumerable.Range(0, 1000).Select(_ => Guid.NewGuid()).ToArray()));
        atTheLimits.Audience!.PlanCodes.Should().HaveCount(100);
        atTheLimits.Audience.TenantIds.Should().HaveCount(1000);

        // The contract asks for one character at least, not for one that is not blank: a title of
        // a space and a message of a line break are valid, and kept as sent.
        var blank = Guid.NewGuid();
        var blankText = await platform.PutAnnouncementAsync(blank, Announcement(blank, title: " ", message: "\n", tenantIds: [Guid.NewGuid()]));
        blankText.Title.Should().Be(" ");
        blankText.Message.Should().Be("\n");
        (await HeldAsync(platform)).Single(a => a.Id == blank).Should().Match<AnnouncementDto>(a => a.Title == " " && a.Message == "\n");
    }

    [Fact]
    public async Task WhatThePlatformAnnounces_IsInTheAuditLog_WithWhoCausedIt_ButInNoShopsHistory()
    {
        var platform = await _factory.PlatformAsync(actor: "somying@platform.test");
        var automatic = await _factory.PlatformAsync(actor: null);
        var id = Guid.NewGuid();
        await platform.PutAnnouncementAsync(id, Announcement(id, 1, title: "Before"));
        await automatic.PutAnnouncementAsync(id, Announcement(id, 2, title: "After"));
        (await platform.DeleteAsync($"{V1}/announcements/{id}")).EnsureSuccessStatusCode();

        await _factory.WithDbAsync(async db =>
        {
            var logs = await db.AuditLogs.Where(a => a.EntityId == id).OrderBy(a => a.CreatedAt).ToListAsync();
            logs.Select(a => (a.EntityType, a.Action, a.Actor, a.EntityLabel)).Should().Equal(
                ("PlatformAnnouncement", AuditAction.Created, "somying@platform.test", "Before"),
                ("PlatformAnnouncement", AuditAction.Updated, "system", "After"),
                ("PlatformAnnouncement", AuditAction.Deleted, "somying@platform.test", "After"));
            logs.Should().OnlyContain(a => a.UserId == Guid.Empty && a.TenantId == Guid.Empty, "it is the installation's, not one shop's");

            var edit = JsonDocument.Parse(logs[1].Changes).RootElement;
            edit.GetProperty("title").GetProperty("old").GetString().Should().Be("Before");
            edit.GetProperty("title").GetProperty("new").GetString().Should().Be("After");
            edit.GetProperty("version").GetProperty("new").GetInt64().Should().Be(2);
            edit.TryGetProperty("message", out _).Should().BeFalse("it did not change");
        });

        var owner = await _factory.SignInAsync("owner@a.test");
        (await owner.GetStringAsync("/api/audit-logs")).Should().NotContain(id.ToString()).And.NotContain("somying@platform.test");
    }

    [Fact]
    public async Task NothingAShopsUserCanCall_WritesAnAnnouncement()
    {
        // This product has no announcements of its own: the platform's are the only ones, and
        // they are the platform's alone to change.
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        await platform.PutAnnouncementAsync(id, Announcement(id, title: "From the platform"));
        var owner = await _factory.SignInAsync("owner@a.test");

        (await owner.PostAsJsonAsync("/api/announcements", Announcement(Guid.NewGuid()))).IsSuccessStatusCode.Should().BeFalse();
        (await owner.PutAsJsonAsync($"/api/announcements/{id}", Announcement(id, 9, title: "Changed by the shop"))).IsSuccessStatusCode.Should().BeFalse();
        (await owner.DeleteAsync($"/api/announcements/{id}")).IsSuccessStatusCode.Should().BeFalse();

        (await HeldAsync(platform)).Single(a => a.Id == id).Should().Match<AnnouncementDto>(a => a.Version == 1 && a.Title == "From the platform");
    }

    // ---------- What a shop is shown ----------

    [Fact]
    public async Task ATenant_IsShownWhatIsForEveryone_ForItsPlan_OrForItself()
    {
        var platform = await _factory.PlatformAsync();
        var pro = NewPlanCode();
        var basic = NewPlanCode();
        var (_, proOwner) = await TenantOnPlanAsync(platform, pro);
        var (onBasic, basicOwner) = await TenantOnPlanAsync(platform, basic);

        var everyone = Guid.NewGuid();
        var forPro = Guid.NewGuid();
        var forTheBasicTenant = Guid.NewGuid();
        var forProOrTheBasicTenant = Guid.NewGuid();
        var forOthers = Guid.NewGuid();
        await platform.PutAnnouncementAsync(everyone, Announcement(everyone));
        await platform.PutAnnouncementAsync(forPro, Announcement(forPro, planCodes: [pro]));
        await platform.PutAnnouncementAsync(forTheBasicTenant, Announcement(forTheBasicTenant, tenantIds: [onBasic.Id]));
        await platform.PutAnnouncementAsync(forProOrTheBasicTenant, Announcement(forProOrTheBasicTenant, planCodes: [pro], tenantIds: [onBasic.Id]));
        await platform.PutAnnouncementAsync(forOthers, Announcement(forOthers, planCodes: [NewPlanCode()], tenantIds: [Guid.NewGuid()]));

        (await ShownIdsAsync(proOwner)).Should().Contain(new[] { everyone, forPro, forProOrTheBasicTenant })
            .And.NotContain(new[] { forTheBasicTenant, forOthers });
        (await ShownIdsAsync(basicOwner)).Should().Contain(new[] { everyone, forTheBasicTenant, forProOrTheBasicTenant })
            .And.NotContain(new[] { forPro, forOthers });
    }

    [Fact]
    public async Task ATenantWithoutAnEntitlement_IsShownOnlyWhatIsForEveryoneOrNamesIt()
    {
        var platform = await _factory.PlatformAsync();
        var (tenant, owner) = await TenantOnPlanAsync(platform, planCode: null);

        var everyone = Guid.NewGuid();
        var forIt = Guid.NewGuid();
        var forAPlan = Guid.NewGuid();
        var forAPlanOrIt = Guid.NewGuid();
        await platform.PutAnnouncementAsync(everyone, Announcement(everyone));
        await platform.PutAnnouncementAsync(forIt, Announcement(forIt, tenantIds: [tenant.Id]));
        await platform.PutAnnouncementAsync(forAPlan, Announcement(forAPlan, planCodes: ["pro", ""]));
        await platform.PutAnnouncementAsync(forAPlanOrIt, Announcement(forAPlanOrIt, planCodes: ["pro"], tenantIds: [tenant.Id]));

        (await ShownIdsAsync(owner)).Should().Contain(new[] { everyone, forIt, forAPlanOrIt }).And.NotContain(forAPlan);
    }

    [Fact]
    public async Task ThePlanThatCounts_IsTheOneTheTenantIsOnNow()
    {
        var platform = await _factory.PlatformAsync();
        var before = NewPlanCode();
        var after = NewPlanCode();
        var (tenant, owner) = await TenantOnPlanAsync(platform, before);
        var forBefore = Guid.NewGuid();
        var forAfter = Guid.NewGuid();
        await platform.PutAnnouncementAsync(forBefore, Announcement(forBefore, planCodes: [before]));
        await platform.PutAnnouncementAsync(forAfter, Announcement(forAfter, planCodes: [after]));
        (await ShownIdsAsync(owner)).Should().Contain(forBefore).And.NotContain(forAfter);

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, planCode: after));

        (await ShownIdsAsync(owner)).Should().Contain(forAfter).And.NotContain(forBefore);
    }

    [Fact]
    public async Task OnlyWhatIsRunningNow_IsShown()
    {
        var platform = await _factory.PlatformAsync();
        var owner = await _factory.SignInAsync("owner@a.test");
        var now = DateTime.UtcNow;
        var running = Guid.NewGuid();
        var withoutEnd = Guid.NewGuid();
        var notYet = Guid.NewGuid();
        var over = Guid.NewGuid();
        var endsBeforeItStarts = Guid.NewGuid();
        await platform.PutAnnouncementAsync(running, Announcement(running, startsAt: now.AddHours(-1), endsAt: now.AddHours(1)));
        await platform.PutAnnouncementAsync(withoutEnd, Announcement(withoutEnd, startsAt: now.AddDays(-30), endsAt: null));
        await platform.PutAnnouncementAsync(notYet, Announcement(notYet, startsAt: now.AddHours(1), endsAt: now.AddHours(2)));
        await platform.PutAnnouncementAsync(over, Announcement(over, startsAt: now.AddHours(-2), endsAt: now.AddMinutes(-1)));
        await platform.PutAnnouncementAsync(endsBeforeItStarts, Announcement(endsBeforeItStarts, startsAt: now.AddHours(-1), endsAt: now.AddHours(-2)));

        (await ShownIdsAsync(owner)).Should().Contain(new[] { running, withoutEnd }).And.NotContain(new[] { notYet, over, endsBeforeItStarts });
        // The platform's list holds them all, shown or not.
        (await HeldIdsAsync(platform)).Should().Contain(new[] { running, withoutEnd, notYet, over, endsBeforeItStarts });
    }

    [Fact]
    public async Task AShop_IsNeverShownAnotherShopsAnnouncement_NorWhoElseOneIsFor()
    {
        var platform = await _factory.PlatformAsync();
        var plan = NewPlanCode();
        var (_, myOwner) = await TenantOnPlanAsync(platform, plan);
        var (theirs, theirOwner) = await TenantOnPlanAsync(platform, NewPlanCode());
        var forThem = Guid.NewGuid();
        var forBoth = Guid.NewGuid();
        await platform.PutAnnouncementAsync(forThem, Announcement(forThem, tenantIds: [theirs.Id]));
        await platform.PutAnnouncementAsync(forBoth, Announcement(forBoth, planCodes: [plan], tenantIds: [theirs.Id]));

        // The shop is the one of the access token; a tenant named in the address changes nothing.
        var response = await myOwner.GetAsync($"/api/announcements?tenantId={theirs.Id}");

        var raw = await response.Content.ReadAsStringAsync();
        var shown = await ReadAsync<List<ActiveAnnouncementDto>>(response);
        shown.Select(a => a.Id).Should().Contain(forBoth).And.NotContain(forThem);
        raw.Should().NotContain(theirs.Id.ToString(), "who else an announcement is for is not the shop's business")
            .And.NotContain("audience")
            .And.NotContain(plan);
        (await ShownIdsAsync(theirOwner)).Should().Contain(new[] { forThem, forBoth });
    }

    [Fact]
    public async Task EverySignedInRole_IsShownThem_AndNobodyElse()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        await platform.PutAnnouncementAsync(id, Announcement(id, title: "สำหรับทุกคน", message: "บรรทัดแรก\nบรรทัดสอง", severity: "Warning"));
        var admin = await _factory.AddUserAsync(ApiFactory.TenantA, $"admin-{Guid.NewGuid():N}@a.test", UserRole.Admin);

        foreach (var user in new[] { admin.Email, "owner@a.test", "cashier@a.test", "viewer@a.test" })
        {
            var shown = (await ShownAsync(await _factory.SignInAsync(user, ApiFactory.TenantA))).Single(a => a.Id == id);
            shown.Should().Match<ActiveAnnouncementDto>(a =>
                a.Version == 1 && a.Title == "สำหรับทุกคน" && a.Message == "บรรทัดแรก\nบรรทัดสอง" && a.Severity == AnnouncementSeverity.Warning, user);
        }

        (await (await _factory.AnonymousAsync()).GetAsync("/api/announcements")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await (await _factory.PlatformAsync()).GetAsync("/api/announcements")).StatusCode.Should().Be(HttpStatusCode.NotFound, "the internal port serves nothing of /api");
    }

    [Fact]
    public async Task TheMostSevere_AreShownFirst_ThenTheNewest()
    {
        var platform = await _factory.PlatformAsync();
        var (tenant, owner) = await TenantOnPlanAsync(platform, planCode: null);
        var now = DateTime.UtcNow;
        var oldInfo = Guid.NewGuid();
        var newInfo = Guid.NewGuid();
        var critical = Guid.NewGuid();
        var warning = Guid.NewGuid();
        // Only for this tenant, so announcements of other tests do not come in between.
        await platform.PutAnnouncementAsync(oldInfo, Announcement(oldInfo, startsAt: now.AddHours(-3), tenantIds: [tenant.Id]));
        await platform.PutAnnouncementAsync(newInfo, Announcement(newInfo, startsAt: now.AddHours(-1), tenantIds: [tenant.Id]));
        await platform.PutAnnouncementAsync(critical, Announcement(critical, severity: "Critical", startsAt: now.AddHours(-5), tenantIds: [tenant.Id]));
        await platform.PutAnnouncementAsync(warning, Announcement(warning, severity: "Warning", startsAt: now.AddHours(-2), tenantIds: [tenant.Id]));

        var mine = new[] { oldInfo, newInfo, critical, warning };
        (await ShownIdsAsync(owner)).Where(mine.Contains).Should().Equal(critical, warning, newInfo, oldInfo);
    }
}

[Trait("Category", "Postgres")]
public class AnnouncementPostgresTests : AnnouncementApiTests, IClassFixture<PostgresApiFactory>
{
    public AnnouncementPostgresTests(PostgresApiFactory factory) : base(factory)
    {
    }
}

[Trait("Category", "Postgres")]
public class AnnouncementConcurrencyPostgresTests : IClassFixture<PostgresApiFactory>
{
    private readonly PostgresApiFactory _factory;

    public AnnouncementConcurrencyPostgresTests(PostgresApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task VersionsSentAtOnce_LeaveTheHighest_InOneRow()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();

        var responses = await Task.WhenAll(Enumerable.Range(1, 8).Select(version =>
            platform.SendAnnouncementAsync(id, Announcement(id, version, title: $"v{version}"))));

        responses.Select(r => r.StatusCode).Should().OnlyContain(status => status == HttpStatusCode.OK);
        var held = (await platform.GetFromJsonAsync<AnnouncementListDto>($"{V1}/announcements", ApiFactory.Json))!.Items.Single(a => a.Id == id);
        held.Version.Should().Be(8);
        held.Title.Should().Be("v8");
        await _factory.WithDbAsync(async db =>
        {
            (await db.PlatformAnnouncements.CountAsync(a => a.Id == id)).Should().Be(1);
            (await db.AuditLogs.CountAsync(a => a.EntityId == id && a.Action == AuditAction.Created)).Should().Be(1);
        });
    }
}

/// <summary>Who is shown an announcement and when, without a server: the edges of the rule.</summary>
public class AnnouncementRuleTests
{
    private static readonly DateTime Now = new(2031, 5, 1, 12, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Tenant = Guid.NewGuid();

    private static PlatformAnnouncement Running(DateTime? startsAt = null, DateTime? endsAt = null, string[]? planCodes = null, Guid[]? tenantIds = null) => new()
    {
        Id = Guid.NewGuid(),
        Version = 1,
        Title = "t",
        Message = "m",
        Severity = AnnouncementSeverity.Info,
        StartsAt = startsAt ?? Now.AddHours(-1),
        EndsAt = endsAt,
        PlanCodes = JsonSerializer.Serialize(planCodes ?? []),
        TenantIds = JsonSerializer.Serialize(tenantIds ?? [])
    };

    private static bool Shown(PlatformAnnouncement announcement, string? planCode = "pro", Guid? tenantId = null, DateTime? now = null) =>
        AnnouncementService.IsShownTo(announcement, tenantId ?? Tenant, planCode, now ?? Now);

    [Fact]
    public void TheWindow_IncludesItsStart_AndNotItsEnd()
    {
        Shown(Running(startsAt: Now)).Should().BeTrue("startsAt <= now");
        Shown(Running(startsAt: Now.AddTicks(1))).Should().BeFalse();
        Shown(Running(endsAt: Now)).Should().BeFalse("endsAt is exclusive");
        Shown(Running(endsAt: Now.AddTicks(1))).Should().BeTrue();
        Shown(Running(), now: Now.AddYears(10)).Should().BeTrue("without an end it runs until withdrawn");
    }

    [Fact]
    public void BothListsEmpty_IsEveryTenant_WithOrWithoutAPlan()
    {
        Shown(Running()).Should().BeTrue();
        Shown(Running(), planCode: null).Should().BeTrue();
        Shown(Running(), tenantId: Guid.NewGuid()).Should().BeTrue();
    }

    [Fact]
    public void AListedPlan_IsMatchedAgainstTheTenantsPlan_AndNoPlanMatchesNone()
    {
        var forPro = Running(planCodes: ["pro"]);

        Shown(forPro, planCode: "pro").Should().BeTrue();
        Shown(forPro, planCode: "basic").Should().BeFalse();
        Shown(forPro, planCode: null).Should().BeFalse("a tenant without an entitlement has no plan");
    }

    [Fact]
    public void AListedTenant_IsShownIt_WhateverItsPlan()
    {
        var forTheTenant = Running(planCodes: ["enterprise"], tenantIds: [Tenant]);

        Shown(forTheTenant, planCode: "basic").Should().BeTrue();
        Shown(forTheTenant, planCode: null).Should().BeTrue();
        Shown(forTheTenant, planCode: "basic", tenantId: Guid.NewGuid()).Should().BeFalse();
    }
}
