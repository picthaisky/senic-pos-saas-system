using FluentAssertions;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Tests.Services;

/// <summary>
/// What the legacy block says of an old subscription's end date (LegacyCatalog.ValidUntilOf): the
/// date while it lies ahead, and no end from the instant it is reached. The platform keeps every
/// date it is given and takes one at or before its own now as lapsed, so the date of a shop that
/// works must never arrive there once it has passed.
/// </summary>
public class LegacyCatalogTests
{
    private static readonly DateTime Now = new(2026, 12, 5, 3, 0, 0, DateTimeKind.Utc);

    /// <summary>The smallest step the platform and PostgreSQL keep: ten ticks.</summary>
    private static readonly TimeSpan Microsecond = TimeSpan.FromTicks(10);

    public static IEnumerable<object[]> Rows() => new (string Row, DateTime EndDate, DateTime? Reported)[]
    {
        ("ends in half a year", Now.AddMonths(6), Now.AddMonths(6)),
        ("ends tomorrow", Now.AddDays(1), Now.AddDays(1)),
        ("ends in a microsecond", Now + Microsecond, Now + Microsecond),
        ("ends at this instant", Now, null),
        ("ended a microsecond ago", Now - Microsecond, null),
        ("ended three days ago, within the platform's grace days", Now.AddDays(-3), null),
        ("ended two years ago", Now.AddYears(-2), null),
        ("never had a date written (the type's default)", default, null)
    }.Select(row => new object[] { row.Row, row.EndDate, row.Reported! });

    [Theory]
    [MemberData(nameof(Rows))]
    public void TheEndDateIsReported_OnlyWhileItLiesAhead(string row, DateTime endDate, DateTime? reported)
    {
        LegacyCatalog.ValidUntilOf(endDate, Now).Should().Be(reported, row);
    }

    [Fact]
    public void AtTheInstantOfTheEndDate_ThereIsAlreadyNoEnd_AsThePlatformTakesThatInstantAsLapsed()
    {
        // The platform: until <= now is lapsed. So the last answer with the date is the one
        // given a microsecond before it, and the first without it is the one given at it.
        var endDate = new DateTime(2027, 1, 31, 17, 0, 0, DateTimeKind.Utc);

        LegacyCatalog.ValidUntilOf(endDate, endDate - Microsecond).Should().Be(endDate);
        LegacyCatalog.ValidUntilOf(endDate, endDate).Should().BeNull();
        LegacyCatalog.ValidUntilOf(endDate, endDate + Microsecond).Should().BeNull();
    }

    [Fact]
    public void TheDateIsCutToMicroseconds_BeforeItIsCompared_AsThePlatformStoresIt()
    {
        // Nine ticks into the microsecond that starts at Now. The platform would store it as Now
        // and find it lapsed at Now, although the uncut date is still ahead: no end is reported.
        var endDate = Now.AddTicks(9);

        LegacyCatalog.ValidUntilOf(endDate, Now).Should().BeNull();
        LegacyCatalog.ValidUntilOf(endDate, Now.AddTicks(5)).Should().BeNull();

        // A date that is reported is the cut one: what the platform stores is what it was sent.
        var reported = LegacyCatalog.ValidUntilOf(Now.AddTicks(19), Now);
        reported.Should().Be(Now + Microsecond);
        (reported!.Value.Ticks % 10).Should().Be(0);
    }

    [Theory]
    [InlineData(DateTimeKind.Unspecified)]
    [InlineData(DateTimeKind.Utc)]
    public void TheDateIsReadAsUtc_AndReportedAsUtc(DateTimeKind kind)
    {
        // The column holds UTC; a provider may hand the value back without saying so.
        var endDate = DateTime.SpecifyKind(Now.AddDays(1), kind);

        var reported = LegacyCatalog.ValidUntilOf(endDate, Now);

        reported.Should().Be(Now.AddDays(1));
        reported!.Value.Kind.Should().Be(DateTimeKind.Utc);
    }

    [Theory]
    [InlineData(SubscriptionStatus.Active)]
    [InlineData(SubscriptionStatus.Inactive)]
    [InlineData(SubscriptionStatus.Suspended)]
    [InlineData(SubscriptionStatus.Cancelled)]
    [InlineData(SubscriptionStatus.Expired)]
    [InlineData((SubscriptionStatus)9)] // a value written by hand
    public void EveryOldStatusIsAShopThatWorks_SoNoRowIsReportedAsStopped(SubscriptionStatus old)
    {
        var status = LegacyCatalog.StatusOf(old);

        status.Should().Be(EntitlementStatus.Active);
        EntitlementService.AllowsWork(new TenantEntitlement { Status = status }, Now).Should().BeTrue();
    }
}
