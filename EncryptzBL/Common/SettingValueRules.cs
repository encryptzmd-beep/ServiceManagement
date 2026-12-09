using System.Text.RegularExpressions;

namespace EncryptzBL.Common
{
    /// <summary>
    /// Checks a value typed in Settings against the setting's DataType before it is stored.
    /// A blank number used to be stored as empty text, which the rules read as their default
    /// (Service.MinCompletionPhotos blank = 1 photo) while the screen showed an empty box.
    /// </summary>
    public static class SettingValueRules
    {
        private static readonly Regex WholeNumber = new(@"^\d{1,9}$", RegexOptions.Compiled);

        /// <summary>The refusal for this value, or null when it may be stored.</summary>
        public static string? Problem(string? dataType, string settingKey, string? value)
        {
            if (!string.Equals((dataType ?? "").Trim(), "int", StringComparison.OrdinalIgnoreCase)) return null;
            return WholeNumber.IsMatch((value ?? "").Trim())
                ? null
                : $"{Name(settingKey)} must be a whole number of 0 or more";
        }

        /// <summary>"Service.MinCompletionPhotos" → "MinCompletionPhotos".</summary>
        private static string Name(string key)
        {
            var i = (key ?? "").IndexOf('.');
            return i < 0 ? key ?? "" : key![(i + 1)..];
        }
    }
}
