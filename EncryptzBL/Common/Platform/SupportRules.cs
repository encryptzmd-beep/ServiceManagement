namespace EncryptzBL.Common.Platform
{
    /// <summary>A screenshot sent with a support message.</summary>
    public sealed record SupportUpload(string FileName, byte[] Content);

    /// <summary>The rules of support tickets (SaaS plan, Phase 7, MainDB 54).</summary>
    public static class SupportRules
    {
        public const int MaxFiles = 3;
        public const int MaxFileBytes = 2 * 1024 * 1024;
        /// <summary>The largest request with its screenshots.</summary>
        public const long MaxRequestBytes = MaxFiles * MaxFileBytes + 64 * 1024;
        public const int MaxSubject = 200;
        public const int MaxBody = 4000;
        /// <summary>The note given when a ticket is handed to someone (MainDB 76).</summary>
        public const int MaxAssignNote = 500;

        public static readonly string[] Statuses = { "Open", "WaitingOnCustomer", "Resolved", "Closed" };
        public static readonly string[] Priorities = { "Normal", "High", "Urgent" };
        /// <summary>How the client reached the team when the team writes a ticket down (MainDB 78).</summary>
        public static readonly string[] Channels = { "Phone", "Email", "WhatsApp", "Other" };
        /// <summary>When a client wants the call back (MainDB 78).</summary>
        public static readonly string[] CallbackTimes = { "Asap", "Morning", "Afternoon", "Evening" };
        public const int MaxCallbackNote = 1000;

        /// <summary>
        /// The number to call, tidied (digits, a leading +, single spaces), or null when it is not a phone
        /// number: 7 to 15 digits, nothing but digits, spaces, dashes, brackets and a leading +.
        /// </summary>
        public static string? Phone(string? text)
        {
            var t = (text ?? "").Trim();
            if (t.Length == 0 || t.Length > 20) return null;
            if (t.Where((ch, i) => !(char.IsAsciiDigit(ch) || ch is ' ' or '-' or '(' or ')' || (ch == '+' && i == 0))).Any()) return null;
            var digits = t.Count(char.IsAsciiDigit);
            if (digits < 7 || digits > 15) return null;
            var tidy = new string(t.Select(ch => ch is '-' or '(' or ')' ? ' ' : ch).ToArray());
            return string.Join(' ', tidy.Split(' ', StringSplitOptions.RemoveEmptyEntries));
        }

        /// <summary>image/png or image/jpeg from the first bytes (never from the name or the browser's word), else null.</summary>
        public static string? ImageType(byte[] bytes)
        {
            if (bytes.Length >= 8 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
                && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A) return "image/png";
            if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF) return "image/jpeg";
            return null;
        }

        /// <summary>A plain file name to show: no folders, no control characters, up to 100 characters, with the right extension.</summary>
        public static string FileName(string? name, string contentType)
        {
            var file = (name ?? "").Replace('\\', '/').Split('/').Last();
            file = new string(file.Where(ch => !char.IsControl(ch) && ch is not ('"' or '<' or '>' or '|' or ':' or '*' or '?')).ToArray()).Trim();
            var ext = contentType == "image/png" ? ".png" : ".jpg";
            var stem = Path.GetFileNameWithoutExtension(file);
            if (stem.Length == 0) stem = "screenshot";
            if (stem.Length > 90) stem = stem[..90];
            return stem + ext;
        }

        /// <summary>Why the message cannot be sent, or null.</summary>
        public static string? MessageProblem(string? subject, string? body, bool needsSubject)
        {
            if (needsSubject && (subject ?? "").Trim().Length < 3) return "Write a short subject.";
            if (needsSubject && (subject ?? "").Trim().Length > MaxSubject) return $"The subject is up to {MaxSubject} characters.";
            var b = (body ?? "").Trim();
            if (b.Length < (needsSubject ? 3 : 1)) return needsSubject ? "Write what happened." : "Write your message.";
            if (b.Length > MaxBody) return $"The message is up to {MaxBody} characters.";
            return null;
        }

        /// <summary>Why the screenshots are not taken, or null.</summary>
        public static string? FilesProblem(IReadOnlyList<SupportUpload> files)
        {
            if (files.Count > MaxFiles) return $"Attach up to {MaxFiles} screenshots.";
            foreach (var f in files)
            {
                if (f.Content.Length == 0) return "A screenshot is empty.";
                if (f.Content.Length > MaxFileBytes) return "A screenshot is larger than 2 MB.";
                if (ImageType(f.Content) == null) return "Screenshots must be PNG or JPEG pictures.";
            }
            return null;
        }
    }
}
