using EncryptzBL.Common;
using EncryptzBL.Common.Service;
using Xunit;

namespace EncryptzTests
{
    // Settings > a number setting (Service.MinCompletionPhotos, running numbers, padding) is checked before it is stored
    public class SettingValueRulesTests
    {
        [Theory]
        [InlineData("0")]
        [InlineData("1")]
        [InlineData(" 4 ")]
        [InlineData("1000")]
        public void Whole_numbers_are_stored(string value)
            => Assert.Null(SettingValueRules.Problem("int", "Service.MinCompletionPhotos", value));

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("  ")]
        [InlineData("-1")]
        [InlineData("2.5")]
        [InlineData("abc")]
        [InlineData("9999999999")]
        public void Blank_or_bad_numbers_are_refused(string? value)
            => Assert.Equal("MinCompletionPhotos must be a whole number of 0 or more",
                            SettingValueRules.Problem("int", "Service.MinCompletionPhotos", value));

        [Theory]
        [InlineData("string", "")]
        [InlineData("bool", "true")]
        [InlineData("textarea", "")]
        [InlineData(null, "anything")]
        public void Other_types_are_not_checked_here(string? type, string value)
            => Assert.Null(SettingValueRules.Problem(type, "Service.PhotoCategories", value));

        [Fact]
        public void Zero_photos_saved_in_settings_means_no_photo_needed()
        {
            // the value the Settings screen now stores when the admin types 0
            Assert.Null(SettingValueRules.Problem("int", "Service.MinCompletionPhotos", "0"));
            Assert.Null(ServiceWorkflowRules.PhotoProblem(0, ServiceWorkflowRules.ParseMinPhotos("0")));
        }

        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        [Fact]
        public void Both_save_paths_check_the_values_first()
        {
            var s = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "Settings", "Modules", "SettingsService.cs"));
            var update = s.IndexOf("public async Task<ApiResponse<int>> Update(", StringComparison.Ordinal);
            var bulk = s.IndexOf("public async Task<ApiResponse<string>> BulkUpdate(", StringComparison.Ordinal);
            Assert.True(update >= 0 && bulk >= 0);
            Assert.True(s.IndexOf("ValueProblem(", update, StringComparison.Ordinal) < s.IndexOf("sp_Settings_Update", update, StringComparison.Ordinal));
            Assert.True(s.IndexOf("ValueProblem(", bulk, StringComparison.Ordinal) < s.IndexOf("sp_Settings_BulkUpdate", bulk, StringComparison.Ordinal));
            Assert.Contains("SettingValueRules.Problem(setting.DataType, setting.SettingKey, u.SettingValue)", s);
        }
    }
}
