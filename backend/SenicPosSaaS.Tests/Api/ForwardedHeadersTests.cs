using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// Whose X-Forwarded-For the API believes, on real sockets. It decides which address the
/// sign-in limit counts against, so only the stack's own proxy network may set it
/// (senic-tenants-platform docs/integration-security.md): not, say, the containers of other
/// stacks that share senic-internal with the API and can reach its public port directly.
/// </summary>
public class ForwardedHeadersTests : IClassFixture<ForwardedHeadersTests.CallerIsTheProxy>, IClassFixture<ForwardedHeadersTests.CallerIsNotTheProxy>
{
    private const int PerMinute = 4;

    public abstract class StrictSignInFactory : SocketApiFactory
    {
        protected override string AllowedNetwork => "127.0.0.1/32";

        /// <summary>ForwardedHeaders:TrustedNetworks, in order.</summary>
        protected abstract string[] TrustedNetworks { get; }

        protected override void ConfigureSettings(IWebHostBuilder builder)
        {
            base.ConfigureSettings(builder);
            builder.UseSetting("LoginProtection:RequestsPerMinutePerIp", PerMinute.ToString());
            for (var i = 0; i < TrustedNetworks.Length; i++)
                builder.UseSetting($"ForwardedHeaders:TrustedNetworks:{i}", TrustedNetworks[i]);
        }
    }

    /// <summary>The tests call from 127.0.0.1, here the network of the stack's own proxy.</summary>
    public class CallerIsTheProxy : StrictSignInFactory
    {
        protected override string[] TrustedNetworks => ["127.0.0.0/8"];
    }

    /// <summary>
    /// The proxy's network is another one, as seen by a container on senic-internal; the second,
    /// optional entry is left blank, as the stack does when TRUSTED_PROXY_NETWORK is not set.
    /// </summary>
    public class CallerIsNotTheProxy : StrictSignInFactory
    {
        protected override string[] TrustedNetworks => ["172.30.1.0/24", ""];
    }

    private readonly CallerIsTheProxy _proxy;
    private readonly CallerIsNotTheProxy _other;

    public ForwardedHeadersTests(CallerIsTheProxy proxy, CallerIsNotTheProxy other)
    {
        _proxy = proxy;
        _other = other;
    }

    /// <summary>Failed sign-ins, each claiming to come from a different client (and naming a different account, so no lockout).</summary>
    private static async Task<List<HttpStatusCode>> SignInAsManyClientsAsync(SocketApiFactory api)
    {
        using var caller = api.ClientOn(api.Public, key: null);
        var statuses = new List<HttpStatusCode>();
        for (var i = 1; i <= PerMinute + 2; i++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/login")
            {
                Content = JsonContent.Create(new { tenantId = ApiFactory.TenantA, email = $"nobody-{i}@a.test", password = "wrong-password" })
            };
            request.Headers.Add("X-Forwarded-For", $"198.51.100.{i}");
            statuses.Add((await caller.SendAsync(request)).StatusCode);
        }
        return statuses;
    }

    [Fact]
    public async Task FromTheProxysNetwork_EachForwardedClient_IsCountedOnItsOwn()
    {
        (await SignInAsManyClientsAsync(_proxy)).Should().OnlyContain(s => s == HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task FromAnyOtherNetwork_TheForwardedAddressIsIgnored_AndTheCallerIsCountedAsItself()
    {
        var statuses = await SignInAsManyClientsAsync(_other);

        statuses.Take(PerMinute).Should().OnlyContain(s => s == HttpStatusCode.Unauthorized);
        statuses.Skip(PerMinute).Should().OnlyContain(s => s == HttpStatusCode.TooManyRequests);
    }
}
