namespace SenicPosSaaS.Application.Common;

/// <summary>
/// The stable names of the errors the API explains to a person. A response carries one as
/// "code" next to the English "detail", with the values the sentence needs in "params"; the web
/// app shows its own sentence for the code in the user's language
/// (frontend/src/i18n/locales, section "errors").
///
/// A code is a contract: never rename or reuse one. A new code needs a sentence in every
/// locale file; a frontend test reads this file and fails when one is missing.
/// </summary>
public static class ErrorCodes
{
    // Sales
    public const string CustomerNotFound = "customer_not_found";
    public const string ItemNotFound = "item_not_found";
    /// <summary>params: name, available</summary>
    public const string InsufficientStock = "insufficient_stock";
    // The bill would not come to what the cashier saw; nothing was saved.
    /// <summary>params: expected, netAmount, totalAmount, discountAmount, pointsDiscount, taxAmount</summary>
    public const string SaleTotalChanged = "sale_total_changed";
    // The item was closed for sale after the till loaded it.
    /// <summary>params: name</summary>
    public const string ItemNotForSale = "item_not_for_sale";
    public const string BillDiscountNegative = "bill_discount_negative";
    public const string BillDiscountTooLarge = "bill_discount_too_large";
    /// <summary>params: name</summary>
    public const string LineDiscountInvalid = "line_discount_invalid";
    public const string PointsNegative = "points_negative";
    public const string PointsNeedCustomer = "points_need_customer";
    public const string PointsNotAccepted = "points_not_accepted";
    public const string PointsLeaveNothing = "points_leave_nothing";
    /// <summary>params: balance</summary>
    public const string NotEnoughPoints = "not_enough_points";
    // Points are only spent while the server can check the balance.
    public const string PointsOffline = "points_offline";
    // Line and bill discounts together are more than a cashier may give.
    /// <summary>params: discount, percent, max</summary>
    public const string DiscountOverLimit = "discount_over_limit";
    // A manager wanted to throw away a bill that is a sale already.
    /// <summary>params: number</summary>
    public const string SaleAlreadyRecorded = "sale_already_recorded";
    // A copy of a bill that a manager has thrown away.
    /// <summary>params: name, time</summary>
    public const string SaleDiscarded = "sale_discarded";
    public const string OwnSalesHidden = "own_sales_hidden";
    public const string SaleBusy = "sale_busy";
    public const string CancelBusy = "cancel_busy";
    public const string PointsBusy = "points_busy";

    // Records that must be unique
    /// <summary>params: sku</summary>
    public const string SkuTaken = "sku_taken";
    /// <summary>params: barcode, name</summary>
    public const string BarcodeTaken = "barcode_taken";
    /// <summary>params: email</summary>
    public const string CustomerEmailTaken = "customer_email_taken";
    /// <summary>params: email</summary>
    public const string UserEmailTaken = "user_email_taken";
    public const string DuplicateValue = "duplicate_value";
    public const string DataChanged = "data_changed";

    // Users and signing in
    public const string CannotChangeOwnAccount = "cannot_change_own_account";
    public const string LastOwner = "last_owner";
    public const string SignInFailed = "sign_in_failed";
    public const string TooManySignInAttempts = "too_many_sign_in_attempts";
    /// <summary>Only an Admin may create an Admin, make someone one, or reset an Admin's password.</summary>
    public const string AdminRoleRestricted = "admin_role_restricted";
    /// <summary>A recovery link that is unknown, used, replaced or expired: always this one code.</summary>
    public const string RecoveryLinkInvalid = "recovery_link_invalid";
    /// <summary>A support link that is unknown, used or expired: always this one code.</summary>
    public const string SupportLinkInvalid = "support_link_invalid";
    /// <summary>A support session tried to change something. It can only look.</summary>
    public const string SupportReadOnly = "support_read_only";

    // The shop's plan (what the tenants platform allows; only when enforcement is on)
    /// <summary>Sign-in refused: no plan on record, or it is suspended, cancelled or expired.</summary>
    public const string SubscriptionInactive = "subscription_inactive";
    /// <summary>params: limit</summary>
    public const string UserLimitReached = "user_limit_reached";
    /// <summary>params: limit</summary>
    public const string ProductLimitReached = "product_limit_reached";
    public const string FeatureNotInPlan = "feature_not_in_plan";

    // Reports
    public const string PeriodReversed = "period_reversed";
    /// <summary>params: days</summary>
    public const string PeriodTooLong = "period_too_long";

    // Importing items from a file. The first group refuses the whole file.
    public const string ImportFileType = "import_file_type";
    public const string ImportFileUnreadable = "import_file_unreadable";
    public const string ImportFileEmpty = "import_file_empty";
    /// <summary>params: column</summary>
    public const string ImportMissingColumn = "import_missing_column";
    /// <summary>params: max</summary>
    public const string ImportTooManyRows = "import_too_many_rows";
    // The rest describe one row of the file ("column" is the name of a field of an item).
    /// <summary>params: column</summary>
    public const string ImportRequired = "import_required";
    /// <summary>params: column, max</summary>
    public const string ImportTooLong = "import_too_long";
    /// <summary>params: column</summary>
    public const string ImportNotANumber = "import_not_a_number";
    /// <summary>params: column</summary>
    public const string ImportNotWhole = "import_not_whole";
    /// <summary>params: sku, row</summary>
    public const string ImportDuplicateSku = "import_duplicate_sku";
    /// <summary>params: barcode, row</summary>
    public const string ImportDuplicateBarcode = "import_duplicate_barcode";

    // Items
    public const string ItemHasSales = "item_has_sales";
    public const string QuantityNegative = "quantity_negative";

    // Item pictures
    public const string ImageType = "image_type";
    /// <summary>params: megabytes</summary>
    public const string ImageTooLarge = "image_too_large";

    // Push notifications
    public const string PushNotConfigured = "push_not_configured";
    public const string PushEndpointUnknown = "push_endpoint_unknown";
}
