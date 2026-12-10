using EncryptzBL.Common.Provisioning;

namespace EncryptzBL.Common
{
    /// <summary>The Google account an ID token proves: its stable id (sub), its verified e-mail and name.</summary>
    public sealed record GoogleIdentity(string Subject, string Email, string Name);

    /// <summary>
    /// Checks a Google ID token ("credential" of Sign in with Google): Google's signature, the issuer,
    /// that it is not expired, that it was made for our client id, and that the e-mail is verified.
    /// Returns null for anything else.
    /// </summary>
    public interface IGoogleIdTokenValidator
    {
        Task<GoogleIdentity?> Validate(string idToken, string clientId);
    }

    /// <summary>The Google sign-in setting (MainDB 61): off while GoogleClientId is empty.</summary>
    public sealed class GoogleSignInSettings
    {
        private readonly PlatformSettingsReader _settings;
        public GoogleSignInSettings(PlatformSettingsReader settings) => _settings = settings;

        /// <summary>The client id, or "" when Google sign-in is off.</summary>
        public async Task<string> ClientId()
        {
            var all = await _settings.ReadAll();
            return all.TryGetValue(PlatformSettingRules.GoogleClientId, out var v)
                && PlatformSettingRules.Validate(PlatformSettingRules.GoogleClientId, v).Error == null
                ? (v ?? "").Trim()
                : "";
        }

        /// <summary>The client id for the platform console login, or "" while PlatformGoogleSignIn is off (MainDB 64).</summary>
        public async Task<string> PlatformClientId()
        {
            var all = await _settings.ReadAll();
            var on = all.TryGetValue(PlatformSettingRules.PlatformGoogleSignIn, out var v) && bool.TryParse(v, out var b) && b;
            return on ? await ClientId() : "";
        }

        /// <summary>true = a new Google account may skip the SMS code (GoogleSignUpVerifyLater, MainDB 63).</summary>
        public async Task<bool> VerifyLater()
        {
            var all = await _settings.ReadAll();
            return all.TryGetValue(PlatformSettingRules.GoogleSignUpVerifyLater, out var v)
                && bool.TryParse(v, out var on) && on;
        }
    }
}
