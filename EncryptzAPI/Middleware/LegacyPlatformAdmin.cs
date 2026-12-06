namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// The old Platform Admin route (api/Platform, api/platform/verification) for main-database users
    /// with the PlatformAdmin claim. On by default, so nothing changes on deploy. Once every platform
    /// administrator works in the platform console (/platform), set PlatformAdmin:LegacyConsole = false:
    /// those users then count as plain users on the old route. A company's own Admin / CompanyAdmin
    /// keeps managing that company there either way (branches, module and branch access).
    /// </summary>
    public static class LegacyPlatformAdmin
    {
        public const string SettingKey = "PlatformAdmin:LegacyConsole";

        public static bool IsOn(IConfiguration configuration)
            => configuration.GetValue(SettingKey, true);
    }
}
