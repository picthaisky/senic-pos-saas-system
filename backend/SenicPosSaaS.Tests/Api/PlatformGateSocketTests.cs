using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// The API on real sockets (Kestrel on two loopback ports), reading the port and the peer from
/// the connection as it does in production. The other gate tests tell the API where a request
/// "arrived"; these check that it finds out by itself.
/// </summary>
public abstract class SocketApiFactory : ApiFactory
{
    public int Public { get; } = FreePort();
    public int Internal { get; } = FreePort();

    protected SocketApiFactory()
    {
        UseKestrel(kestrel =>
        {
            kestrel.Listen(IPAddress.Loopback, Public);
            kestrel.Listen(IPAddress.Loopback, Internal);
        });
    }

    protected override bool UseRealConnectionInfo => true;

    /// <summary>The only address these tests can call from is 127.0.0.1.</summary>
    protected abstract string AllowedNetwork { get; }

    protected override void ConfigureSettings(IWebHostBuilder builder)
    {
        builder.UseSetting("PlatformIntegration:InternalPort", Internal.ToString());
        builder.UseSetting("PlatformIntegration:AllowedNetworks:0", AllowedNetwork);
        // As in the production stack: forwarded headers are believed from the private network.
        builder.UseSetting("ForwardedHeaders:TrustedNetworks:0", "127.0.0.0/8");
    }

    public HttpClient ClientOn(int port, string? key = PlatformKey)
    {
        StartServer();
        var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        if (key != null) client.DefaultRequestHeaders.Add("X-Platform-Key", key);
        return client;
    }

    private static int FreePort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }
}

public class PlatformGateSocketTests : IClassFixture<PlatformGateSocketTests.LoopbackAllowed>, IClassFixture<PlatformGateSocketTests.OnlyThePlatformAllowed>
{
    public class LoopbackAllowed : SocketApiFactory
    {
        protected override string AllowedNetwork => "127.0.0.1/32";
    }

    public class OnlyThePlatformAllowed : SocketApiFactory
    {
        protected override string AllowedNetwork => $"{PlatformAddress}/32";
    }

    private const string Capabilities = $"{PlatformCalls.V1}/capabilities";

    private readonly LoopbackAllowed _api;
    private readonly OnlyThePlatformAllowed _strict;

    public PlatformGateSocketTests(LoopbackAllowed api, OnlyThePlatformAllowed strict)
    {
        _api = api;
        _strict = strict;
    }

    [Fact]
    public async Task TheIntegrationApi_AnswersOnTheInternalPortOnly()
    {
        using var onInternal = _api.ClientOn(_api.Internal);
        using var onPublic = _api.ClientOn(_api.Public);

        (await onInternal.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await onPublic.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task EverythingElse_AnswersOnThePublicPortOnly_ExceptHealth()
    {
        using var onInternal = _api.ClientOn(_api.Internal);
        using var onPublic = _api.ClientOn(_api.Public);
        var credentials = new { tenantId = ApiFactory.TenantA, email = "nobody@a.test", password = "wrong-password" };

        (await onPublic.PostAsJsonAsync("/api/auth/login", credentials)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await onInternal.PostAsJsonAsync("/api/auth/login", credentials)).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await onPublic.GetAsync("/api/inventory")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await onInternal.GetAsync("/api/inventory")).StatusCode.Should().Be(HttpStatusCode.NotFound);

        (await onPublic.GetAsync("/health")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await onInternal.GetAsync("/health")).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task TheKey_IsCheckedLast()
    {
        using var wrongKey = _api.ClientOn(_api.Internal, key: "wrong");
        using var noKey = _api.ClientOn(_api.Internal, key: null);
        using var wrongKeyOnPublic = _api.ClientOn(_api.Public, key: "wrong");

        (await wrongKey.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await noKey.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await wrongKeyOnPublic.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.NotFound, "the port is checked before the key");
    }

    [Fact]
    public async Task AnAddressOutsideTheAllowList_IsRefused_AndCannotGetInByClaimingAnotherInXForwardedFor()
    {
        using var caller = _strict.ClientOn(_strict.Internal);
        (await caller.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.NotFound, "127.0.0.1 is not in this allow-list");

        // The caller sits on a network whose forwarded headers the API believes (for sign-in rate
        // limiting), and names the platform's address. The allow-list must still see 127.0.0.1.
        caller.DefaultRequestHeaders.Add("X-Forwarded-For", ApiFactory.PlatformAddress);
        (await caller.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task TheAllowedAddress_IsNotLockedOut_ByAForwardedHeaderNamingSomeoneElse()
    {
        using var caller = _api.ClientOn(_api.Internal);
        caller.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.9");

        (await caller.GetAsync(Capabilities)).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
