using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// Every message box in the web app is the app's own dialog (DialogService and app-dialog), never the
    /// browser's alert, confirm or prompt box ("localhost:4200 says ...").
    /// </summary>
    public class NoBrowserDialogTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static readonly Regex Native = new(@"(?:\bwindow\.|(?<![.\w$]))(alert|confirm|prompt)\s*\(", RegexOptions.Compiled);
        private static readonly Regex OwnMethod = new(@"^\s*(async\s+)?(alert|confirm|prompt)\s*\(", RegexOptions.Compiled);

        [Fact]
        public void The_web_app_uses_no_browser_dialog_box()
        {
            var app = Path.Combine(Root(), "encryptzUI", "src", "app");
            var files = Directory.GetFiles(app, "*.ts", SearchOption.AllDirectories)
                .Where(f => !f.EndsWith(".spec.ts", StringComparison.OrdinalIgnoreCase)).ToList();
            Assert.True(files.Count > 100, "the UI source was not found");

            var bad = new List<string>();
            foreach (var f in files)
            {
                var lines = File.ReadAllLines(f);
                for (var i = 0; i < lines.Length; i++)
                {
                    var code = Regex.Replace(Regex.Replace(lines[i], @"/\*.*?\*/", ""), @"//.*$", "");
                    if (Regex.IsMatch(code, @"^\s*\*")) continue;        // doc comment
                    if (OwnMethod.IsMatch(code)) continue;               // a component's own confirm() method
                    if (Native.IsMatch(code)) bad.Add($"{Path.GetRelativePath(app, f)}:{i + 1}: {lines[i].Trim()}");
                }
            }
            Assert.True(bad.Count == 0, "Use DialogService (confirm / alert / prompt) instead of the browser's box:\n" + string.Join("\n", bad));
        }
    }
}
