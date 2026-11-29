using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using SenicPosSaaS.API.Platform;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// The checks a call to the integration API must pass (integration-security.md): the internal
/// port, the address allow-list and the service key — and that the internal port serves
/// nothing else.
/// </summary>
public class PlatformGateTests : IClassFixture<ApiFactory>
{
    private const string Capabilities = $"{PlatformCalls.V1}/capabilities";

    private readonly ApiFactory _factory;

    public PlatformGateTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task ACallThatPassesEveryCheck_IsAnswered()
    {
        var platform = await _factory.PlatformAsync();

        var response = await platform.GetAsync(Capabilities);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("product").GetString().Should().Be("pos");
        body.GetProperty("contractVersion").GetString().Should().Be("1.0");
        body.GetProperty("ownerLoginField").GetString().Should().Be("email");
        body.GetProperty("supportsImpersonation").GetBoolean().Should().BeFalse();
        body.GetProperty("limitKeys").EnumerateArray().Select(k => k.GetProperty("key").GetString())
            .Should().BeEquivalentTo("max_users", "max_products");
        body.GetProperty("featureKeys").EnumerateArray().Select(k => k.GetProperty("key").GetString())
            .Should().BeEquivalentTo(PlatformCalls.AllFeatures);
        body.GetProperty("featureKeys")[0].GetProperty("label").GetString().Should().NotBeNullOrEmpty();
    }

    [Fact]
    public async Task OnThePublicPort_TheIntegrationApiDoesNotExist_EvenWithTheKeyFromTheAllowedAddress()
    {
        var onPublicPort = await _factory.PlatformAsync(port: ApiFactory.PublicPort);
        var withoutAnything = await _factory.AnonymousAsync();

        var refused = await onPublicPort.GetAsync(Capabilities);
        refused.StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await withoutAnything.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await onPublicPort.PutAsJsonAsync($"{PlatformCalls.V1}/tenants/{Guid.NewGuid()}", PlatformCalls.TenantBody("Nope", "x@y.test")))
            .StatusCode.Should().Be(HttpStatusCode.NotFound);

        // It cannot be told apart from an address that really does not exist.
        await ShouldLookTheSameAsync(refused, await withoutAnything.GetAsync("/no/such/thing"));
        await ShouldLookTheSameAsync(refused, await withoutAnything.GetAsync($"{PlatformCalls.V1}/no-such-thing"));
    }

    /// <summary>Status, headers and body (but for the trace id) are those of <paramref name="missing"/>.</summary>
    private static async Task ShouldLookTheSameAsync(HttpResponseMessage refused, HttpResponseMessage missing)
    {
        missing.StatusCode.Should().Be(HttpStatusCode.NotFound);
        refused.StatusCode.Should().Be(missing.StatusCode);
        refused.Content.Headers.ContentType.Should().Be(missing.Content.Headers.ContentType);
        refused.Headers.Select(h => h.Key).Should().BeEquivalentTo(missing.Headers.Select(h => h.Key));

        // Read as text: the same refusal is compared with more than one missing address.
        var refusedBody = JsonDocument.Parse(await refused.Content.ReadAsStringAsync()).RootElement;
        var missingBody = JsonDocument.Parse(await missing.Content.ReadAsStringAsync()).RootElement;
        refusedBody.EnumerateObject().Where(p => p.Name != "traceId").Select(p => p.ToString())
            .Should().Equal(missingBody.EnumerateObject().Where(p => p.Name != "traceId").Select(p => p.ToString()));
        refusedBody.TryGetProperty("code", out _).Should().BeFalse();
    }

    [Theory]
    [InlineData("172.30.0.11")] // the neighbour on the same Docker network
    [InlineData("10.0.0.1")]
    [InlineData("203.0.113.7")]
    [InlineData("::1")]
    public async Task FromAnAddressOutsideTheAllowList_ItDoesNotExist_EvenWithTheKey(string address)
    {
        var stranger = await _factory.PlatformAsync(address: address);

        var refused = await stranger.GetAsync(Capabilities);

        await ShouldLookTheSameAsync(refused, await stranger.GetAsync("/no/such/thing"));
    }

    [Fact]
    public async Task TheLegacyPlans_AreBehindTheSameChecks()
    {
        const string legacyPlans = $"{PlatformCalls.V1}/legacy/plans";
        var missing = await (await _factory.AnonymousAsync()).GetAsync("/no/such/thing");

        (await (await _factory.PlatformAsync()).GetAsync(legacyPlans)).StatusCode.Should().Be(HttpStatusCode.OK);
        await ShouldLookTheSameAsync(await (await _factory.PlatformAsync(port: ApiFactory.PublicPort)).GetAsync(legacyPlans), missing);
        await ShouldLookTheSameAsync(await (await _factory.PlatformAsync(address: "172.30.0.11")).GetAsync(legacyPlans), missing);
        (await (await _factory.SignInAsync("owner@a.test")).GetAsync(legacyPlans)).StatusCode.Should().Be(HttpStatusCode.NotFound);

        var withoutKey = await (await _factory.PlatformAsync(key: null)).GetAsync(legacyPlans);
        withoutKey.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await withoutKey.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString().Should().Be("invalid_platform_key");
        (await (await _factory.PlatformAsync(key: "not-the-key")).GetAsync(legacyPlans)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task AnIPv4AddressSeenThroughAnIPv6Socket_IsUnwrappedBeforeMatching()
    {
        var mapped = await _factory.PlatformAsync(address: $"::ffff:{ApiFactory.PlatformAddress}");

        (await mapped.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not-the-key")]
    [InlineData(ApiFactory.PlatformKey + "x")]
    public async Task WithoutTheRightKey_TheAnswerIs401(string? key)
    {
        var caller = await _factory.PlatformAsync(key: key);

        var response = await caller.GetAsync(Capabilities);

        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString().Should().Be("invalid_platform_key");
    }

    [Fact]
    public async Task TheHashOfAKey_IsNotAKey()
    {
        // What a leaked product configuration contains must not open the door.
        var caller = await _factory.PlatformAsync(key: PlatformAccess.HashKey(ApiFactory.PlatformKey));

        (await caller.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task DuringARotation_BothKeysAreAccepted()
    {
        (await (await _factory.PlatformAsync(key: ApiFactory.PlatformKey)).GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await (await _factory.PlatformAsync(key: ApiFactory.PreviousPlatformKey)).GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task TheInternalPort_ServesNothingButTheIntegrationApiAndHealth()
    {
        var platform = await _factory.PlatformAsync();

        (await platform.GetAsync("/health")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await platform.GetAsync("/health/ready")).StatusCode.Should().NotBe(HttpStatusCode.NotFound);

        (await platform.PostAsJsonAsync("/api/auth/login", new { tenantId = ApiFactory.TenantA, email = "owner@a.test", password = ApiFactory.Password }))
            .StatusCode.Should().Be(HttpStatusCode.NotFound, "nobody signs in through the internal port");
        (await platform.GetAsync("/api/inventory")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await platform.GetAsync("/hubs/notifications")).StatusCode.Should().Be(HttpStatusCode.NotFound);

        // A signed-in user's token is worth nothing there either.
        var owner = await _factory.SignInAsync("owner@a.test");
        owner.DefaultRequestHeaders.Add(TestConnectionInfo.PortHeader, ApiFactory.InternalPort.ToString());
        (await owner.GetAsync("/api/inventory")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task ASignedInUser_CannotReachTheIntegrationApi()
    {
        var owner = await _factory.SignInAsync("owner@a.test");

        (await owner.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await owner.GetAsync($"{PlatformCalls.V1}/tenants")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task APlatformCall_NeverActsAsAUser_EvenWithAUsersTokenAlongside()
    {
        // Two tenants made by the platform; a token of a user of the first is sent along.
        var platform = await _factory.PlatformAsync();
        var first = await platform.CreateTenantAsync("First");
        var second = await platform.CreateTenantAsync("Second");
        var owner = await _factory.SignInAsync(first.OwnerEmail, first.Id);
        platform.DefaultRequestHeaders.Authorization = owner.DefaultRequestHeaders.Authorization;

        // The platform still sees and changes the other tenant: no query is narrowed to the user's.
        (await platform.GetAsync($"{PlatformCalls.V1}/tenants/{second.Id}")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await platform.PutEntitlementAsync(second.Id, PlatformCalls.Entitlement(1))).Version.Should().Be(1);
    }

    [Fact]
    public async Task TheCorrelationId_ComesBackOnTheAnswer()
    {
        var platform = await _factory.PlatformAsync();
        platform.DefaultRequestHeaders.Add("X-Correlation-Id", "corr-123");

        var response = await platform.GetAsync(Capabilities);

        response.Headers.GetValues("X-Correlation-Id").Should().Equal("corr-123");
    }
}

/// <summary>With no key hash configured there is no integration API at all.</summary>
public class PlatformGateOffTests : IClassFixture<PlatformGateOffTests.Factory>
{
    public class Factory : ApiFactory
    {
        protected override void ConfigureSettings(IWebHostBuilder builder)
        {
            // What the stack file passes when the variable is not set: an empty string.
            builder.UseSetting("PlatformIntegration:KeyHashes:0", "");
            builder.UseSetting("PlatformIntegration:KeyHashes:1", " ");
        }
    }

    private readonly Factory _factory;

    public PlatformGateOffTests(Factory factory)
    {
        _factory = factory;
    }

    [Theory]
    [InlineData(ApiFactory.PlatformKey)]
    [InlineData("")]
    [InlineData(null)]
    public async Task EveryRequest_Gets404_WhateverItPresents(string? key)
    {
        var caller = await _factory.PlatformAsync(key: key);

        (await caller.GetAsync($"{PlatformCalls.V1}/capabilities")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await caller.GetAsync($"{PlatformCalls.V1}/tenants")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await caller.GetAsync($"{PlatformCalls.V1}/announcements")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await caller.GetAsync($"{PlatformCalls.V1}/legacy/plans")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        var id = Guid.NewGuid();
        (await caller.SendAnnouncementAsync(id, PlatformCalls.Announcement(id))).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task TheRestOfTheApi_WorksAsUsual()
    {
        var owner = await _factory.SignInAsync("owner@a.test");

        (await owner.GetAsync("/api/inventory")).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}

/// <summary>
/// Check 1 of integration-security.md: the public reverse proxy refuses /internal/ before its
/// /api/ rule. (CI's stack job also calls it through the running nginx.)
/// </summary>
public class PublicProxyTests
{
    [Fact]
    public void TheWebServer_Answers404ForInternal_BeforeItProxiesTheApi()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null && !File.Exists(Path.Combine(directory.FullName, "frontend", "nginx.conf.template")))
            directory = directory.Parent;
        directory.Should().NotBeNull("the tests run inside the repository");

        var config = File.ReadAllText(Path.Combine(directory!.FullName, "frontend", "nginx.conf.template"));
        var refuse = System.Text.RegularExpressions.Regex.Match(config, @"location\s+/internal/\s*\{\s*return\s+404;\s*\}");
        refuse.Success.Should().BeTrue("nginx must answer 404 for /internal/");
        refuse.Index.Should().BeLessThan(config.IndexOf("location /api/", StringComparison.Ordinal));
        config.Should().NotContain("8081", "the internal port is never proxied");
    }
}

/// <summary>The allow-list, the key hashes and the listening addresses, without a server.</summary>
public class PlatformAccessTests
{
    private static PlatformAccess Access(string[] networks, params string[] keys) => new(new PlatformIntegrationOptions
    {
        AllowedNetworks = [.. networks],
        KeyHashes = keys.Select(PlatformAccess.HashKey).ToList()
    });

    [Theory]
    [InlineData("172.30.0.10/32", "172.30.0.10", true)]
    [InlineData("172.30.0.10/32", "172.30.0.11", false)]
    [InlineData("172.30.0.10", "172.30.0.10", true)] // a single address without a prefix
    [InlineData("172.30.0.10", "172.30.0.9", false)]
    [InlineData("172.30.0.0/24", "172.30.0.200", true)]
    [InlineData("172.30.0.0/24", "172.30.1.1", false)]
    [InlineData("172.30.0.0/24", "::ffff:172.30.0.5", true)]
    [InlineData("fd00::/8", "fd12::1", true)]
    [InlineData("fd00::/8", "172.30.0.10", false)]
    [InlineData("0.0.0.0/0", "::1", false)] // "every IPv4 address" says nothing about IPv6
    public void AnAddress_IsAllowed_OnlyInsideAListedNetwork(string network, string address, bool allowed)
    {
        Access([network], "k").IsAllowedAddress(IPAddress.Parse(address)).Should().Be(allowed);
    }

    [Fact]
    public void AnEmptyAllowList_AllowsNobody_AndAnUnknownPeerIsNeverAllowed()
    {
        Access([], "k").IsAllowedAddress(IPAddress.Parse("172.30.0.10")).Should().BeFalse();
        Access(["", "  "], "k").IsAllowedAddress(IPAddress.Loopback).Should().BeFalse();
        Access(["0.0.0.0/0"], "k").IsAllowedAddress(null).Should().BeFalse();
    }

    [Fact]
    public void AKey_IsAccepted_WhenItsHashIsListed()
    {
        var access = Access(["127.0.0.1"], "new-key", "old-key");

        access.IsEnabled.Should().BeTrue();
        access.IsValidKey("new-key").Should().BeTrue();
        access.IsValidKey("old-key").Should().BeTrue();
        access.IsValidKey("other-key").Should().BeFalse();
        access.IsValidKey("").Should().BeFalse();
        access.IsValidKey(null).Should().BeFalse();
        access.IsValidKey(PlatformAccess.HashKey("new-key")).Should().BeFalse();
    }

    [Fact]
    public void TheConfiguredHash_IsLowercaseHexOfSha256_AndUppercaseIsReadToo()
    {
        // printf %s abc | sha256sum
        const string hashOfAbc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        PlatformAccess.HashKey("abc").Should().Be(hashOfAbc);

        var access = new PlatformAccess(new PlatformIntegrationOptions { KeyHashes = [hashOfAbc.ToUpperInvariant()] });
        access.IsValidKey("abc").Should().BeTrue();
    }

    [Fact]
    public void WithoutAHash_OrWithoutAPort_TheIntegrationIsOff()
    {
        new PlatformAccess(new PlatformIntegrationOptions()).IsEnabled.Should().BeFalse();
        new PlatformAccess(new PlatformIntegrationOptions { KeyHashes = ["", " "] }).IsEnabled.Should().BeFalse();
        new PlatformAccess(new PlatformIntegrationOptions { KeyHashes = [PlatformAccess.HashKey("k")], InternalPort = 0 }).IsEnabled.Should().BeFalse();
    }

    [Theory]
    [InlineData("not-an-address")]
    [InlineData("172.30.0.10/33")]
    public void ANetworkThatCannotBeRead_IsAConfigurationError(string network)
    {
        PlatformAccess.Validate(new PlatformIntegrationOptions { AllowedNetworks = [network] }).Should().Contain("AllowedNetworks");
    }

    [Theory]
    [InlineData("the-key-itself-pasted-by-mistake")]
    [InlineData("ba7816bf")]
    public void AHashThatIsNotASha256_IsAConfigurationError_ThatDoesNotEchoTheValue(string hash)
    {
        var error = PlatformAccess.Validate(new PlatformIntegrationOptions { KeyHashes = [hash] });

        error.Should().Contain("KeyHashes").And.NotContain(hash);
    }

    [Fact]
    public void DefaultOptions_AreValid_WithEnforcementOffAndPort8081()
    {
        var options = new PlatformIntegrationOptions();

        PlatformAccess.Validate(options).Should().BeNull();
        options.InternalPort.Should().Be(8081);
        options.EnforceEntitlements.Should().BeFalse();
    }

    [Theory]
    [InlineData("http://+:8080", null, 8081, "http://+:8080;http://+:8081")]
    [InlineData("https://localhost:7103;http://localhost:5247", null, 8081, "https://localhost:7103;http://localhost:5247;http://localhost:8081")]
    [InlineData("http://+:8080;http://+:8081", null, 8081, "http://+:8080;http://+:8081")]
    [InlineData("http://+:8080", null, 9000, "http://+:8080;http://+:9000")]
    [InlineData("http://+:8080", null, 0, "http://+:8080")]
    [InlineData(null, "8080", 8081, "http://*:8080;http://*:8081")]
    [InlineData(null, null, 8081, "http://localhost:5000;http://localhost:8081")]
    public void TheApi_ListensOnItsUsualAddresses_PlusTheInternalPort(string? urls, string? httpPorts, int internalPort, string expected)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["urls"] = urls, ["http_ports"] = httpPorts })
            .Build();

        string.Join(';', PlatformListener.Urls(configuration, internalPort)).Should().Be(expected);
    }
}
