using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.DTOs.Shop;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Infrastructure.Data;
using static SenicPosSaaS.Tests.Api.PlatformCalls;

namespace SenicPosSaaS.Tests.Api;

/// <summary>How shop codes are made, shown and read back.</summary>
public class LoginCodeTests
{
    [Fact]
    public void Codes_AreLongEnough_Unambiguous_AndDifferentEveryTime()
    {
        var codes = Enumerable.Range(0, 2000).Select(_ => LoginCode.Generate()).ToList();

        codes.Should().OnlyContain(code => code.Length == LoginCode.Length && code.All(LoginCode.Alphabet.Contains));
        codes.Should().OnlyHaveUniqueItems();
        LoginCode.Length.Should().BeGreaterThanOrEqualTo(8);
        LoginCode.Alphabet.ToCharArray().Should().OnlyHaveUniqueItems();
        LoginCode.Alphabet.Should().NotContainAny("0", "O", "1", "I", "L", "Z", "5", "S", "8", "B", "U", "A", "E");
        // Every character is drawn in every position, so nothing about a code is fixed.
        for (var position = 0; position < LoginCode.Length; position++)
            codes.Select(code => code[position]).Distinct().Should().HaveCount(LoginCode.Alphabet.Length);
    }

    [Theory]
    [InlineData("K7RM4WXC")]
    [InlineData("K7RM-4WXC")]
    [InlineData("  k7rm 4wxc  ")]
    [InlineData("k7-rm-4w-xc")]
    [InlineData("K7RM–4WXC")] // en dash
    [InlineData("K7RM−4WXC")] // minus sign
    [InlineData("K7RM 4WXC​\t\n")] // no-break space, zero-width space, tab, line break
    public void WhatPeopleType_ReadsAsTheStoredCode(string typed)
    {
        LoginCode.Normalize(typed).Should().Be("K7RM4WXC");
        LoginCode.Normalize(LoginCode.Format("K7RM4WXC")!).Should().Be("K7RM4WXC");
    }

    [Fact]
    public void Codes_AreShownInTwoGroups()
    {
        LoginCode.Format("K7RM4WXC").Should().Be("K7RM-4WXC");
        LoginCode.Format(null).Should().BeNull();
    }
}

/// <summary>Counts password checks, so a test can see that a refusal always costs the same one.</summary>
public class CountingPasswordHasher : IPasswordHasher
{
    private readonly IdentityPasswordHasher _inner = new();

    public ConcurrentQueue<string?> Checked { get; } = new();

    public string Hash(string password) => _inner.Hash(password);

    public bool Verify(string? hash, string password)
    {
        Checked.Enqueue(hash);
        return _inner.Verify(hash, password);
    }
}

public class CountingHasherFactory : ApiFactory
{
    public CountingPasswordHasher Hasher { get; } = new();

    protected override void ConfigureTestServices(IServiceCollection services) =>
        services.Replace(ServiceDescriptor.Singleton<IPasswordHasher>(Hasher));
}

public class ShopCodeApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public ShopCodeApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static Task<HttpResponseMessage> LoginAsync(HttpClient client, string shop, string email, string password = ApiFactory.Password) =>
        client.PostAsJsonAsync("/api/auth/login", new { tenantId = shop, email, password });

    private async Task<(NewTenant Tenant, string Code)> NewShopAsync()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var state = await platform.GetFromJsonAsync<TenantStateDto>($"{V1}/tenants/{tenant.Id}", ApiFactory.Json);
        return (tenant, state!.LoginCode!);
    }

    [Fact]
    public async Task EveryAnswerAboutATenant_CarriesTheSameCode()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        var body = TenantBody("With a code", "owner@code.test");

        var created = await platform.PutAsJsonAsync($"{V1}/tenants/{id}", body);
        var repeated = await platform.PutAsJsonAsync($"{V1}/tenants/{id}", body);

        created.StatusCode.Should().Be(HttpStatusCode.Created);
        repeated.StatusCode.Should().Be(HttpStatusCode.OK);
        var createdBody = await created.Content.ReadAsStringAsync();
        (await repeated.Content.ReadAsStringAsync()).Should().Be(createdBody, "201 and 200 have the same body");

        var code = JsonDocument.Parse(createdBody).RootElement.GetProperty("loginCode").GetString()!;
        code.Should().MatchRegex($"^[{LoginCode.Alphabet}]{{4}}-[{LoginCode.Alphabet}]{{4}}$");
        (await platform.GetFromJsonAsync<TenantStateDto>($"{V1}/tenants/{id}", ApiFactory.Json))!.LoginCode.Should().Be(code);
        (await platform.GetFromJsonAsync<PageDto<TenantStateDto>>($"{V1}/tenants?pageSize=200", ApiFactory.Json))!
            .Items.Single(t => t.TenantId == id).LoginCode.Should().Be(code);

        // It stays the same when the profile changes.
        var renamed = await platform.PutAsJsonAsync($"{V1}/tenants/{id}", new { name = "Renamed" });
        (await renamed.Content.ReadFromJsonAsync<TenantStateDto>(ApiFactory.Json))!.LoginCode.Should().Be(code);
    }

    [Fact]
    public async Task SignIn_AcceptsTheCodeOrTheTenantId_HoweverTheyAreWritten()
    {
        var (tenant, code) = await NewShopAsync();

        foreach (var typed in new[]
                 {
                     code, code.ToLowerInvariant(), code.Replace("-", ""), $"  {code.Replace("-", " ")} ", code.Replace("-", "–"),
                     tenant.Id.ToString(), tenant.Id.ToString().ToUpperInvariant(), $" {tenant.Id} ", tenant.Id.ToString("N")
                 })
        {
            var response = await LoginAsync(await _factory.AnonymousAsync(), typed, tenant.OwnerEmail);
            response.StatusCode.Should().Be(HttpStatusCode.OK, $"\"{typed}\" names the shop");
            (await response.Content.ReadFromJsonAsync<AuthResponseDto>(ApiFactory.Json))!.User.TenantId.Should().Be(tenant.Id);
        }
    }

    [Fact]
    public async Task ASessionStartedWithTheCode_IsRefreshedAsUsual()
    {
        var (tenant, code) = await NewShopAsync();
        var browser = await _factory.AnonymousAsync();
        (await LoginAsync(browser, code, tenant.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.OK);

        var refreshed = await browser.PostAsync("/api/auth/refresh", null);

        refreshed.StatusCode.Should().Be(HttpStatusCode.OK);
        (await refreshed.Content.ReadFromJsonAsync<AuthResponseDto>(ApiFactory.Json))!.User.TenantId.Should().Be(tenant.Id);
    }

    [Fact]
    public async Task TheCodeOfOneShop_DoesNotOpenAnother()
    {
        var (_, code) = await NewShopAsync();
        var (other, _) = await NewShopAsync();

        (await LoginAsync(await _factory.AnonymousAsync(), code, other.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task SignIn_IgnoresATokenSentAlong_WhichWouldHideTheOtherShops()
    {
        var (tenant, code) = await NewShopAsync();
        var signedInElsewhere = await _factory.SignInAsync("owner@a.test");

        (await LoginAsync(signedInElsewhere, code, tenant.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await LoginAsync(signedInElsewhere, tenant.Id.ToString(), tenant.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task SwitchingBetweenTheCodeAndTheId_GivesNoExtraAttempts()
    {
        var (tenant, code) = await NewShopAsync();
        var client = await _factory.AnonymousAsync();

        // Five attempts in all, whichever way the shop is named.
        foreach (var typed in new[] { code, tenant.Id.ToString(), code.ToLowerInvariant(), tenant.Id.ToString("N"), code.Replace("-", "") })
            (await LoginAsync(client, typed, tenant.OwnerEmail, "wrong-password")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        (await LoginAsync(client, code, tenant.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.TooManyRequests);
        (await LoginAsync(client, tenant.Id.ToString(), tenant.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.TooManyRequests);
    }

    [Fact]
    public async Task AnUnknownCode_IsRefusedAndLockedLikeARealOne_HoweverItIsWritten()
    {
        var (tenant, code) = await NewShopAsync();
        var client = await _factory.AnonymousAsync();
        // "BBBB-BBBB" can never be drawn: B is not in the alphabet.
        async Task<List<(HttpStatusCode Status, string Body)>> TryAsync(string shop, string email)
        {
            var answers = new List<(HttpStatusCode, string)>();
            foreach (var typed in new[] { shop, shop.ToLowerInvariant(), shop.Replace("-", ""), shop.Replace("-", " "), shop, shop })
            {
                var response = await LoginAsync(client, typed, email, "wrong-password");
                var problem = (await response.Content.ReadFromJsonAsync<Dictionary<string, JsonElement>>())!;
                problem.Remove("traceId");
                answers.Add((response.StatusCode, JsonSerializer.Serialize(problem)));
            }
            return answers;
        }

        var real = await TryAsync(code, tenant.OwnerEmail);

        real.Select(a => a.Status).Should().Equal(
            HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized,
            HttpStatusCode.TooManyRequests);
        (await TryAsync("BBBB-BBBB", tenant.OwnerEmail)).Should().Equal(real, "an unknown code");
        (await TryAsync(code, "nobody@shop.test")).Should().Equal(real, "an unknown email");
        (await TryAsync(Guid.NewGuid().ToString(), "nobody@shop.test")).Should().Equal(real, "an unknown tenant id");
    }

    [Fact]
    public async Task AUserWithNoShop_IsNeverReachedThroughACodeThatBelongsToNone()
    {
        // An unknown code is looked up as the empty tenant id, so that the work is the same.
        var stray = await _factory.AddUserAsync(Guid.Empty, $"stray-{Guid.NewGuid():N}@shop.test", UserRole.Owner);

        (await LoginAsync(await _factory.AnonymousAsync(), "BBBB-CCCC", stray.Email)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await LoginAsync(await _factory.AnonymousAsync(), "---", stray.Email)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task AMissingOrOverlongShop_IsAnInvalidRequest()
    {
        var client = await _factory.AnonymousAsync();

        (await client.PostAsJsonAsync("/api/auth/login", new { email = "owner@a.test", password = "x" })).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await LoginAsync(client, "  ", "owner@a.test")).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await LoginAsync(client, new string('K', 101), "owner@a.test")).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task AnOverlongEmailOrPassword_IsAnInvalidRequest_AndAShortWrongPasswordIsAFailedSignIn()
    {
        var (tenant, code) = await NewShopAsync();
        var client = await _factory.AnonymousAsync();
        var longEmail = $"{new string('a', 200)}@shop.test";

        // More often than the lockout allows: a refused request is not counted as an attempt.
        for (var attempt = 0; attempt < 6; attempt++)
            (await LoginAsync(client, code, longEmail)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await LoginAsync(client, code, tenant.OwnerEmail, new string('x', PasswordRules.MaximumLength + 1))).StatusCode.Should().Be(HttpStatusCode.BadRequest);

        (await LoginAsync(client, code, tenant.OwnerEmail, "x")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await LoginAsync(client, code, tenant.OwnerEmail, new string('x', PasswordRules.MaximumLength))).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await LoginAsync(client, code, tenant.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task ManagersSeeTheirOwnShopsCode_AndNobodyElseDoes()
    {
        var (tenant, code) = await NewShopAsync();
        var cashier = await _factory.AddUserAsync(tenant.Id, $"cashier-{Guid.NewGuid():N}@shop.test", UserRole.Cashier);
        const string url = "/api/shop-settings/login-code";

        (await (await _factory.SignInAsync(tenant.OwnerEmail, tenant.Id)).GetFromJsonAsync<LoginCodeDto>(url))!.LoginCode.Should().Be(code);
        (await (await _factory.SignInAsync(cashier.Email, tenant.Id)).GetAsync(url)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await (await _factory.AnonymousAsync()).GetAsync(url)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        // Tenant B has users but is not in the registry, so it has no code.
        (await (await _factory.SignInAsync("owner@b.test")).GetFromJsonAsync<LoginCodeDto>(url))!.LoginCode.Should().BeNull();
    }

    [Fact]
    public async Task ATenantWithoutACode_GetsOneWhenThePlatformSendsItAgain()
    {
        // As left by an older version of the API, which does not know the column.
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        await _factory.WithDbAsync(async db =>
        {
            db.Tenants.Add(new Tenant { Id = id, Name = "From an older version", CreatedAt = DateTime.UtcNow });
            await db.SaveChangesAsync();
        });
        (await platform.GetFromJsonAsync<TenantStateDto>($"{V1}/tenants/{id}", ApiFactory.Json))!.LoginCode.Should().BeNull();

        var response = await platform.PutAsJsonAsync($"{V1}/tenants/{id}", new { name = "From an older version" });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        (await response.Content.ReadFromJsonAsync<TenantStateDto>(ApiFactory.Json))!.LoginCode.Should().NotBeNullOrEmpty();
    }
}

[Trait("Category", "Postgres")]
public class ShopCodePostgresTests : ShopCodeApiTests, IClassFixture<PostgresApiFactory>
{
    public ShopCodePostgresTests(PostgresApiFactory factory) : base(factory)
    {
    }
}

public class SignInWorkTests : IClassFixture<CountingHasherFactory>
{
    private readonly CountingHasherFactory _factory;

    public SignInWorkTests(CountingHasherFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task EveryRefusal_ChecksExactlyOnePassword_WhateverExists()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var code = (await platform.GetFromJsonAsync<TenantStateDto>($"{V1}/tenants/{tenant.Id}", ApiFactory.Json))!.LoginCode!;
        var inactive = await _factory.AddUserAsync(tenant.Id, $"left-{Guid.NewGuid():N}@shop.test", UserRole.Cashier, isActive: false);
        var client = await _factory.AnonymousAsync();

        async Task<string?[]> ChecksOfAsync(string shop, string email, string password)
        {
            _factory.Hasher.Checked.Clear();
            (await client.PostAsJsonAsync("/api/auth/login", new { tenantId = shop, email, password })).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
            return _factory.Hasher.Checked.ToArray();
        }

        // Null: checked against a hash that stands in for the missing account.
        (await ChecksOfAsync(code, tenant.OwnerEmail, "wrong")).Should().ContainSingle().Which.Should().NotBeNull();
        (await ChecksOfAsync(code, "nobody@shop.test", "wrong")).Should().Equal((string?)null);
        (await ChecksOfAsync("BBBB-BBBB", tenant.OwnerEmail, "wrong")).Should().Equal((string?)null);
        (await ChecksOfAsync(Guid.NewGuid().ToString(), tenant.OwnerEmail, "wrong")).Should().Equal((string?)null);
        (await ChecksOfAsync(code, inactive.Email, ApiFactory.Password)).Should().Equal((string?)null);
    }

    [Fact]
    public void TheStandInHash_NeverMatches()
    {
        new IdentityPasswordHasher().Verify(null, "").Should().BeFalse();
        new IdentityPasswordHasher().Verify(null, ApiFactory.Password).Should().BeFalse();
    }
}

/// <summary>Hands out the codes it is given first, then random ones.</summary>
public class ScriptedLoginCodes : ILoginCodeGenerator
{
    public ConcurrentQueue<string> Next { get; } = new();

    string ILoginCodeGenerator.Next() => Next.TryDequeue(out var code) ? code : LoginCode.Generate();
}

public class ScriptedCodesPostgresFactory : PostgresApiFactory
{
    public ScriptedLoginCodes Codes { get; } = new();

    protected override void ConfigureTestServices(IServiceCollection services) =>
        services.Replace(ServiceDescriptor.Singleton<ILoginCodeGenerator>(Codes));
}

[Trait("Category", "Postgres")]
public class ShopCodeCollisionPostgresTests : IClassFixture<ScriptedCodesPostgresFactory>
{
    private readonly ScriptedCodesPostgresFactory _factory;

    public ShopCodeCollisionPostgresTests(ScriptedCodesPostgresFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task ATakenCode_IsDrawnAgain()
    {
        var platform = await _factory.PlatformAsync();
        var first = await CodeOfNewTenantAsync(platform);

        _factory.Codes.Next.Enqueue(LoginCode.Normalize(first));
        _factory.Codes.Next.Enqueue(LoginCode.Normalize(first));
        var second = await CodeOfNewTenantAsync(platform);

        second.Should().NotBe(first);
        _factory.Codes.Next.Should().BeEmpty("both taken codes were drawn and passed over");
    }

    [Fact]
    public async Task TheSameCodeDrawnByTenantsCreatedAtOnce_GoesToOneOfThem_AndAllAreCreated()
    {
        var platform = await _factory.PlatformAsync();
        const int tenants = 3;
        for (var i = 0; i < tenants; i++)
            _factory.Codes.Next.Enqueue("C2C2C2C2");

        var codes = await Task.WhenAll(Enumerable.Range(0, tenants).Select(_ => CodeOfNewTenantAsync(platform)));

        codes.Should().OnlyHaveUniqueItems();
        codes.Should().Contain("C2C2-C2C2");
    }

    [Fact]
    public async Task TheDatabaseItself_RefusesASecondTenantWithTheSameCode()
    {
        await _factory.WithDbAsync(async db =>
        {
            db.Tenants.AddRange(
                new Tenant { Id = Guid.NewGuid(), Name = "One", LoginCode = "D3D3D3D3", CreatedAt = DateTime.UtcNow },
                new Tenant { Id = Guid.NewGuid(), Name = "Two", LoginCode = "D3D3D3D3", CreatedAt = DateTime.UtcNow });
            await db.Invoking(d => d.SaveChangesAsync()).Should().ThrowAsync<DbUpdateException>();
        });
    }

    private static async Task<string> CodeOfNewTenantAsync(HttpClient platform)
    {
        var id = Guid.NewGuid();
        var response = await platform.PutAsJsonAsync($"{V1}/tenants/{id}", TenantBody("Colliding", $"owner-{id:N}@shop.test"));
        response.StatusCode.Should().Be(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<TenantStateDto>(ApiFactory.Json))!.LoginCode!;
    }
}

/// <summary>Tenants that do not come through the integration API get a code too.</summary>
public class ShopCodeStartupTests
{
    private readonly IdentityPasswordHasher _hasher = new();

    private static ApplicationDbContext NewDatabase() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>().UseInMemoryDatabase($"codes-{Guid.NewGuid()}").Options);

    [Fact]
    public async Task Bootstrap_GivesTheTenantACode_ThatIsNotTakenYet()
    {
        await using var db = NewDatabase();
        db.Tenants.Add(new Tenant { Id = Guid.NewGuid(), Name = "Here first", LoginCode = "F4F4F4F4", CreatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        var codes = new ScriptedLoginCodes();
        codes.Next.Enqueue("F4F4F4F4");
        codes.Next.Enqueue("G6G6G6G6");
        var tenantId = Guid.NewGuid();

        await DbInitializer.BootstrapOwnerAsync(db, _hasher, new BootstrapOptions { TenantId = tenantId, OwnerEmail = "a@b.test", OwnerPassword = "First-Owner-Pass-1" }, codes);

        (await db.Tenants.SingleAsync(t => t.Id == tenantId)).LoginCode.Should().Be("G6G6G6G6");
    }

    [Fact]
    public async Task TheDevelopmentSeed_GivesTheDemoTenantItsOwnCode_WhichIsNeverDrawn()
    {
        await using var db = NewDatabase();

        await DbInitializer.SeedAsync(db, _hasher, demoPassword: null);

        (await db.Tenants.SingleAsync(t => t.Id == DbInitializer.DemoTenantId)).LoginCode.Should().Be(DbInitializer.DemoLoginCode);
        LoginCode.Normalize("demo-shop").Should().Be(DbInitializer.DemoLoginCode);
        DbInitializer.DemoLoginCode.Should().Match(code => code.Any(character => !LoginCode.Alphabet.Contains(character)));
    }

    [Fact]
    public async Task TenantsLeftWithoutACode_GetOneAtStart_AndTheOthersKeepTheirs()
    {
        await using var db = NewDatabase();
        var kept = Guid.NewGuid();
        db.Tenants.Add(new Tenant { Id = kept, Name = "Has one", LoginCode = "H7H7H7H7", CreatedAt = DateTime.UtcNow });
        db.Tenants.AddRange(Enumerable.Range(0, 3).Select(i => new Tenant { Id = Guid.NewGuid(), Name = $"None {i}", CreatedAt = DateTime.UtcNow }));
        await db.SaveChangesAsync();

        (await DbInitializer.AssignMissingLoginCodesAsync(db)).Should().Be(3);
        (await DbInitializer.AssignMissingLoginCodesAsync(db)).Should().Be(0);

        var codes = await db.Tenants.Select(t => t.LoginCode).ToListAsync();
        codes.Should().NotContainNulls().And.OnlyHaveUniqueItems();
        (await db.Tenants.SingleAsync(t => t.Id == kept)).LoginCode.Should().Be("H7H7H7H7");
    }
}
