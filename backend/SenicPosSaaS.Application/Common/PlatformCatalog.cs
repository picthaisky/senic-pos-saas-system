namespace SenicPosSaaS.Application.Common;

/// <summary>
/// What this product tells the tenants platform it can enforce (GET /capabilities of the
/// integration API). A key listed here is a promise: every limit is checked and every feature
/// is gated when enforcement is on. Never rename a key: plans on the platform refer to them.
/// </summary>
public static class PlatformCatalog
{
    public const string Product = "pos";
    /// <summary>
    /// <c>major.minor</c> of contracts/product-integration.v1.yaml (its <c>info.version</c>) as this
    /// product implements it. Raise it with the copy of that file.
    /// </summary>
    public const string ContractVersion = "1.2";

    /// <summary>The field of <c>owner</c> the first user signs in with.</summary>
    public const string OwnerLoginField = "email";

    /// <summary>
    /// An email is unique only within its tenant (Users has a unique index on TenantId + Email),
    /// and signing in takes the shop code or the tenant id as well, so the platform must hand
    /// the owner the tenant's loginCode too. "global" would tell it the email alone is enough.
    /// </summary>
    public const string OwnerLoginScope = "tenant";

    public static class Limits
    {
        /// <summary>Users of the shop who can sign in (active accounts).</summary>
        public const string MaxUsers = "max_users";

        /// <summary>Items in the shop's inventory, active or not.</summary>
        public const string MaxProducts = "max_products";
    }

    public static class Features
    {
        /// <summary>The sales report as an Excel file (GET /api/reports/sales.xlsx).</summary>
        public const string ReportsExport = "reports_export";

        /// <summary>Adding and updating items from a .csv or .xlsx file (POST /api/inventory/import).</summary>
        public const string ItemImport = "item_import";

        /// <summary>Reading the history of changes (GET /api/audit-logs). The history is always recorded.</summary>
        public const string AuditLog = "audit_log";

        /// <summary>Low-stock alerts on devices whose app is closed (Web Push).</summary>
        public const string PushNotifications = "push_notifications";
    }

    public static readonly IReadOnlyList<(string Key, string Label)> LimitKeys =
    [
        (Limits.MaxUsers, "Users"),
        (Limits.MaxProducts, "Products")
    ];

    public static readonly IReadOnlyList<(string Key, string Label)> FeatureKeys =
    [
        (Features.ReportsExport, "Sales report export (Excel)"),
        (Features.ItemImport, "Import items from a file"),
        (Features.AuditLog, "Change history"),
        (Features.PushNotifications, "Push notifications")
    ];
}

/// <summary>
/// Error codes of the integration API. They are read by the tenants platform, not shown to a
/// shop's user, so they have no sentence in the web app's locale files (unlike
/// <see cref="ErrorCodes"/>).
/// </summary>
public static class PlatformErrorCodes
{
    public const string InvalidRequest = "invalid_request";
    public const string InvalidKey = "invalid_platform_key";
    public const string TenantNotFound = "tenant_not_found";
    public const string OwnerRequired = "owner_required";
    /// <summary>
    /// For products whose ownerLoginScope is "global". This one's is "tenant": an email is unique
    /// within its tenant only, and a new tenant has no users, so this is never returned.
    /// </summary>
    public const string OwnerLoginTaken = "owner_login_taken";
    public const string OwnerNotFound = "owner_not_found";
    /// <summary>The request id of an owner recovery was used before; its link is never shown again.</summary>
    public const string RecoveryAlreadyRequested = "recovery_already_requested";
    /// <summary>No valid public HTTPS address (OwnerRecovery:PublicUrl) to build the link from.</summary>
    public const string RecoveryNotConfigured = "recovery_not_configured";
    public const string ImpersonationNotSupported = "impersonation_not_supported";
    /// <summary>Impersonation of a tenant with no active owner.</summary>
    public const string NoActiveUser = "no_active_user";
    public const string Busy = "platform_write_busy";
}
