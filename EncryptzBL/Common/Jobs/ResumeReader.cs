using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using EncryptzBL.DTO_s;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor;

namespace EncryptzBL.Common.Jobs
{
    /// <summary>
    /// Reads a resume (PDF or Word .docx) on our own server and guesses the profile in it: the
    /// person, the contact, the work, the education, the skills, the languages and the links.
    /// Nothing is saved here and nothing leaves the server. What is read is a proposal: the
    /// person checks and corrects it before anything is saved, so a wrong guess costs a correction,
    /// never a wrong profile.
    /// </summary>
    public static class ResumeReader
    {
        public const string NothingReadable =
            "We could not read any text in this file. It may be a scanned picture or an old Word (.doc) file. Try a PDF or .docx, or fill it in yourself.";
        public const string OldWord =
            "An old Word (.doc) file cannot be read. Save it as .docx or PDF and try again, or fill it in yourself.";

        private const int MaxPages = 10;
        private const int MaxChars = 100_000;
        private const long MaxDocxXmlBytes = 8 * 1024 * 1024;
        private static readonly TimeSpan ReadTime = TimeSpan.FromSeconds(10);

        private const int MaxExperience = 15;
        private const int MaxEducation = 10;
        private const int MaxSkills = 30;
        private const int MaxLanguages = 10;
        private const int MaxLinks = 8;

        // ── reading the file ──────────────────────────────────────────────────

        /// <summary>
        /// The resume as the person is shown it, or the sentence that says why it cannot be read.
        /// The file is checked first like an upload (type, size, first bytes).
        /// </summary>
        public static async Task<(ResumeReadDto? Data, string? Problem)> ReadAsync(string? fileName, byte[]? content, DateTime today)
        {
            if (content == null || content.Length == 0)
                return (null, "Choose a file");

            var problem = JobsRules.FileProblem(JobsRules.ResumeKind, fileName, content.LongLength, content);
            if (problem != null)
                return (null, problem);

            var extension = Path.GetExtension(JobsRules.SafeFileName(fileName)).ToLowerInvariant();
            if (extension == ".doc")
                return (null, OldWord);

            string text;
            try
            {
                // a broken or hostile file must not hold the request: it is given a fixed time
                var reading = Task.Run(() => extension == ".pdf" ? PdfText(content) : DocxText(content));
                text = await reading.WaitAsync(ReadTime);
            }
            catch
            {
                return (null, NothingReadable);
            }

            if (text.Count(char.IsLetter) < 40)
                return (null, NothingReadable);

            var data = Parse(text, today);
            data.FileName = JobsRules.SafeFileName(fileName);
            return (data, null);
        }

        private static string PdfText(byte[] content)
        {
            var text = new StringBuilder();
            using var pdf = PdfDocument.Open(content);
            foreach (var page in pdf.GetPages().Take(MaxPages))
            {
                text.AppendLine(ContentOrderTextExtractor.GetText(page, true));
                if (text.Length > MaxChars) break;
            }
            return Cap(text.ToString());
        }

        /// <summary>The paragraphs of word/document.xml, one a line (table cells too); tabs and breaks kept.</summary>
        private static string DocxText(byte[] content)
        {
            using var zip = new ZipArchive(new MemoryStream(content), ZipArchiveMode.Read);
            // some tools write the folder with a backslash (word\document.xml)
            var entry = zip.GetEntry("word/document.xml")
                        ?? zip.Entries.FirstOrDefault(e => string.Equals(e.FullName.Replace('\\', '/'), "word/document.xml", StringComparison.OrdinalIgnoreCase));
            if (entry == null || entry.Length > MaxDocxXmlBytes)
                return "";

            using var stream = entry.Open();
            using var reader = XmlReader.Create(stream, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, IgnoreComments = true });

            const string w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
            var text = new StringBuilder();
            while (reader.Read() && text.Length <= MaxChars)
            {
                if (reader.NodeType == XmlNodeType.Element && reader.NamespaceURI == w)
                {
                    switch (reader.LocalName)
                    {
                        case "t": text.Append(reader.ReadElementContentAsString()); break;
                        case "tab": text.Append('\t'); break;
                        case "br": case "cr": text.Append('\n'); break;
                    }
                }
                else if (reader.NodeType == XmlNodeType.EndElement && reader.NamespaceURI == w && reader.LocalName == "p")
                    text.Append('\n');
            }
            return Cap(text.ToString());
        }

        private static string Cap(string text) => text.Length > MaxChars ? text.Substring(0, MaxChars) : text;

        // ── the words that are looked for ─────────────────────────────────────

        private enum Part { Top, Summary, Experience, Education, Skills, Languages, Personal, Other }

        private static readonly (Part Part, string[] Names)[] Headings =
        {
            (Part.Summary, new[] { "summary", "profile", "professional summary", "profile summary", "career objective", "objective", "about me", "career summary", "professional profile", "personal profile", "executive summary", "career profile" }),
            (Part.Experience, new[] { "experience", "work experience", "professional experience", "employment history", "employment", "work history", "career history", "experience summary", "employment details", "relevant experience", "experience details", "professional background", "internships", "internship" }),
            (Part.Education, new[] { "education", "academic qualification", "academic qualifications", "educational qualification", "educational qualifications", "qualification", "qualifications", "academics", "academic background", "education and qualifications", "education & qualifications", "academic details", "education details", "educational background", "academic profile" }),
            (Part.Skills, new[] { "skills", "technical skills", "key skills", "core competencies", "skills and abilities", "skills & abilities", "it skills", "software skills", "competencies", "areas of expertise", "expertise", "skill set", "skillset", "professional skills", "computer skills", "technical expertise", "core skills", "tools", "tools and technologies", "technologies", "software proficiency", "computer proficiency" }),
            (Part.Languages, new[] { "languages", "languages known", "language proficiency", "linguistic abilities", "language skills", "language known", "language" }),
            (Part.Personal, new[] { "personal details", "personal information", "personal data", "personal profile details", "personal info" }),
            (Part.Other, new[] { "projects", "academic projects", "certifications", "certificates", "certification", "achievements", "awards", "accomplishments", "hobbies", "interests", "hobbies and interests", "references", "declaration", "strengths", "extra curricular activities", "extracurricular activities", "activities", "training", "trainings", "courses", "publications", "volunteering", "responsibilities", "contact", "contact details", "contact information" })
        };

        private static readonly Dictionary<string, Part> HeadingIndex = Headings
            .SelectMany(h => h.Names.Select(n => (n, h.Part)))
            .ToDictionary(x => x.n, x => x.Part, StringComparer.OrdinalIgnoreCase);

        private static readonly string[] CompanyWords =
        {
            "ltd", "limited", "pvt", "private", "inc", "llc", "llp", "corp", "corporation", "company", "co.", "& co", "technologies", "technology",
            "solutions", "services", "group", "bank", "hospital", "industries", "enterprises", "systems", "associates", "traders", "agency",
            "consultants", "consultancy", "software", "infotech", "international", "global", "motors", "foods", "pharma", "labs", "studio",
            "trust", "foundation", "school", "college", "university", "academy", "institute", "hotel", "resorts", "logistics", "exports", "store", "stores", "mart"
        };

        private static readonly string[] RoleWords =
        {
            "manager", "engineer", "developer", "accountant", "executive", "assistant", "officer", "technician", "analyst", "consultant",
            "intern", "trainee", "lead", "head", "supervisor", "designer", "specialist", "coordinator", "administrator", "director",
            "associate", "clerk", "operator", "teacher", "lecturer", "professor", "nurse", "representative", "staff", "architect",
            "programmer", "tester", "auditor", "cashier", "driver", "electrician", "plumber", "mechanic", "chef", "cook", "receptionist",
            "salesman", "advisor", "adviser", "agent", "helper", "foreman", "pharmacist", "doctor", "therapist", "secretary", "writer",
            "editor", "trainer", "tutor", "owner", "founder", "partner", "president", "vp", "ceo", "cto", "cfo", "hr", "incharge", "in-charge", "fitter", "welder", "storekeeper"
        };

        private static readonly Regex CourseWord = new(
            @"(?<![A-Za-z])(b\.?\s?com|m\.?\s?com|b\.?\s?tech|m\.?\s?tech|b\.?\s?e\.|m\.?\s?e\.|b\.?\s?sc|m\.?\s?sc|b\.?\s?a\.|m\.?\s?a\.|bba|mba|bca|mca|b\.?\s?ed|m\.?\s?ed|ph\.?\s?d|llb|llm|mbbs|bds|b\.?\s?pharm|m\.?\s?pharm|diploma|iti|polytechnic|sslc|ssc|hsc|hsse|vhse|plus\s?two|\+2|higher\s+secondary|senior\s+secondary|secondary|matriculation|10th|12th|x\s?th|xii\s?th|class\s+(x|xii|10|12)|ca\s+(final|inter|intermediate|foundation)|chartered\s+accountant|acca|cma|cs\s+(executive|professional)|bachelor|master|masters|degree|graduation|post\s?graduate|pgdm|pgdca|dca|certificate\s+course)(?![A-Za-z])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        private static readonly Regex InstitutionWord = new(
            @"(?<![A-Za-z])(university|college|institute|institution|school|academy|polytechnic|iit|nit|iim|board|vidyalaya|vidyalayam|campus|icai|cbse|icse)(?![A-Za-z])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        private static readonly string[] KnownLanguages =
        {
            "English", "Malayalam", "Hindi", "Tamil", "Kannada", "Telugu", "Marathi", "Bengali", "Gujarati", "Punjabi", "Urdu", "Arabic",
            "French", "German", "Spanish", "Konkani", "Odia", "Oriya", "Assamese", "Sanskrit", "Japanese", "Chinese", "Mandarin", "Russian",
            "Portuguese", "Italian", "Tulu", "Sindhi", "Nepali", "Sinhala", "Tagalog", "Filipino", "Malay", "Korean", "Persian", "Farsi", "Turkish", "Dutch", "Bhojpuri", "Kashmiri"
        };

        private static readonly string[] States =
        {
            "kerala", "tamil nadu", "karnataka", "andhra pradesh", "telangana", "maharashtra", "goa", "gujarat", "rajasthan", "punjab",
            "haryana", "delhi", "uttar pradesh", "uttarakhand", "bihar", "jharkhand", "west bengal", "odisha", "assam", "madhya pradesh",
            "chhattisgarh", "himachal pradesh", "jammu and kashmir", "puducherry", "pondicherry", "india", "uae", "dubai", "qatar",
            "oman", "saudi arabia", "kuwait", "bahrain"
        };

        private static readonly Regex EmailRx = new(@"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", RegexOptions.CultureInvariant);
        private static readonly Regex PhoneRx = new(@"(?<![\d])(\+?\d{1,3}[\s\-.]?)?(\(?\d{2,5}\)?[\s\-.]?)?\d{3,5}[\s\-.]?\d{3,5}(?![\d])", RegexOptions.CultureInvariant);
        private static readonly Regex LinkRx = new(@"(https?://|www\.)[^\s|,;<>""]+|(?<![@\w.])(linkedin\.com|github\.com|behance\.net|dribbble\.com|gitlab\.com|stackoverflow\.com)/[^\s|,;<>""]+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        private const string MonthNames = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
        private const string DateToken = @"(?:(?:" + MonthNames + @")[\s.,'’\-]*(?:\d{4}|\d{2})|\d{1,2}[/\-.]\d{4}|\d{1,2}[/\-.]\d{2}(?![\d])|(?:19|20)\d{2})";
        private static readonly Regex RangeRx = new(
            @"(?<from>" + DateToken + @")\s*(?:–|—|-|to|till|until|~)\s*(?<to>" + DateToken + @"|present|current(?:ly)?|now|till\s+date|to\s+date|date|ongoing|continuing|working)",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex SinceRx = new(@"(?:since|from)\s+(?<from>" + DateToken + @")", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex YearRx = new(@"(?<![\d])(19[5-9]\d|20\d{2})(?![\d])", RegexOptions.CultureInvariant);
        private static readonly Regex GradeRx = new(
            @"(?<![\d.])(\d{1,2}(?:\.\d{1,2})?\s?%|\d{1,2}(?:\.\d{1,2})?\s?(?:/\s?10\s?)?(?:cgpa|gpa|cpi|sgpa)|(?:cgpa|gpa|cpi)\s?[:\-]?\s?\d{1,2}(?:\.\d{1,2})?|first\s+class(?:\s+with\s+distinction)?|distinction|second\s+class)",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex DobRx = new(@"(?:date\s+of\s+birth|d\.?\s?o\.?\s?b\.?|birth\s*date|born\s+on)\s*[:\-]?\s*(?<d>[^\n|]{6,30})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex PlaceLabelRx = new(@"^(?:city|location|place|current\s+location|address|residence|present\s+address|permanent\s+address)\s*[:\-]\s*(?<v>.+)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex BrokenLink = new(@"((?:https?://|www\.|linkedin\.com/|github\.com/)[^\s|,;<>""]*[-/_])\n([A-Za-z0-9][\w\-./]*)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex Bullet = new(@"^[\s•▪●◦○■□►▶➢➤✓✔·*\-–—>]+", RegexOptions.CultureInvariant);

        // ── reading the text ──────────────────────────────────────────────────

        /// <summary>The guesses in a resume's plain text; public for the tests.</summary>
        public static ResumeReadDto Parse(string text, DateTime today)
        {
            var result = new ResumeReadDto();
            var lines = Lines(text);
            if (lines.Count == 0)
                return result;

            var all = string.Join("\n", lines);

            result.Email = EmailRx.Match(all) is { Success: true } em ? em.Value.Trim('.').ToLowerInvariant() : "";
            result.Phone = FirstPhone(lines);
            // a link that a PDF broke over two lines ("linkedin.com/in/meera-" + "krishnan") is joined again
            result.Links = FindLinks(BrokenLink.Replace(all, "$1$2"));

            // the lines of each part, in the order of the resume; what comes before the first heading is the top
            var parts = new List<(Part Part, List<string> Lines)> { (Part.Top, new List<string>()) };
            foreach (var line in lines)
            {
                var (part, rest) = HeadingOf(line);
                if (part != null)
                {
                    parts.Add((part.Value, new List<string>()));
                    if (rest.Length > 0) parts[^1].Lines.Add(rest);
                }
                else
                    parts[^1].Lines.Add(line);
            }

            List<string> Of(Part p) => parts.Where(x => x.Part == p).SelectMany(x => x.Lines).ToList();

            var top = Of(Part.Top);
            ReadTop(top, result);

            result.Summary = Clip(string.Join(" ", Of(Part.Summary).Select(StripBullet).Where(l => l.Length > 0)), 2000);
            if (result.Summary.Length == 0)
            {
                // a short paragraph at the top, under the name, is the summary of many resumes
                var para = top.Skip(1).Where(l => l.Length > 80 && !EmailRx.IsMatch(l) && !LinkRx.IsMatch(l)).Take(4).ToList();
                result.Summary = Clip(string.Join(" ", para), 2000);
            }

            result.Experience = ReadExperience(Of(Part.Experience), today);
            result.Education = ReadEducation(Of(Part.Education), today.Year);
            result.Skills = ReadSkills(Of(Part.Skills));
            result.Languages = ReadLanguages(Of(Part.Languages), lines);

            var personal = Of(Part.Personal).Concat(top).ToList();
            result.DateOfBirth = FindBirthDate(all, today);
            if (result.City.Length == 0)
                result.City = FindCity(personal.Concat(lines.Take(8)).ToList());

            if (result.Headline.Length == 0 && result.Experience.Count > 0)
            {
                // the current or latest job title is the best headline the resume gives
                result.Headline = result.Experience[0].Title;
                if (result.Headline.Length > 0) result.Unsure.Add("headline");
            }

            result.ExperienceYears = YearsOf(result.Experience, today);
            return result;
        }

        private static List<string> Lines(string text)
            => text.Replace("\r", "\n").Replace(' ', ' ').Split('\n')
                .Select(l => Regex.Replace(l.Replace('\t', ' '), @"[ ]{2,}", "  ").Trim())
                .Where(l => l.Length > 0)
                .ToList();

        private static string StripBullet(string line) => Bullet.Replace(line, "").Trim();

        private static string Clip(string value, int max) => value.Length > max ? value.Substring(0, max).Trim() : value.Trim();

        /// <summary>A heading, and the text after it on the same line ("Skills: Tally, Excel").</summary>
        private static (Part? Part, string Text) HeadingOf(string line)
        {
            if (line.Length > 60)
            {
                var colon = line.IndexOf(':');
                if (colon <= 0 || colon > 40) return (null, "");
            }

            var head = line;
            var rest = "";
            var cut = line.IndexOf(':');
            if (cut > 0)
            {
                head = line.Substring(0, cut);
                rest = line.Substring(cut + 1).Trim();
            }

            var key = Regex.Replace(StripBullet(head).ToLowerInvariant(), @"[^a-z& ]", " ");
            key = Regex.Replace(key, @"\s+", " ").Trim();
            if (key.Length == 0) return (null, "");

            if (HeadingIndex.TryGetValue(key, out var part))
                return (part, rest);
            return (null, "");
        }

        // ── the top: name, headline, contact ──────────────────────────────────

        private static void ReadTop(List<string> top, ResumeReadDto result)
        {
            var candidates = top.Take(6).ToList();
            for (var i = 0; i < candidates.Count; i++)
            {
                var name = NameOf(candidates[i]);
                if (name == null) continue;
                result.FullName = name;

                // the line under the name, when it is short and is not the contact
                for (var j = i + 1; j < Math.Min(i + 3, candidates.Count); j++)
                {
                    var l = StripBullet(candidates[j]);
                    if (l.Length is < 3 or > 80 || EmailRx.IsMatch(l) || LinkRx.IsMatch(l) || Regex.IsMatch(l, @"\d{5,}")) continue;
                    if (l.Contains('|') || l.Count(c => c == ',') > 1) continue;
                    result.Headline = l.Trim(' ', '-', '–', '|', ',');
                    result.Unsure.Add("headline");
                    break;
                }
                return;
            }
        }

        /// <summary>A line that can be a person's name: two to five words of letters, no heading, no contact.</summary>
        private static string? NameOf(string line)
        {
            var l = Regex.Replace(line, @"^(name|full\s+name)\s*[:\-]\s*", "", RegexOptions.IgnoreCase).Trim();
            l = l.Split('|')[0].Trim();
            if (l.Length is < 3 or > 50) return null;
            if (Regex.IsMatch(l, @"resume|curriculum|vitae|\bcv\b|biodata|bio-data", RegexOptions.IgnoreCase)) return null;
            if (!Regex.IsMatch(l, @"^[\p{L}][\p{L}.'’\- ]+$")) return null;

            var words = l.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (words.Length is < 1 or > 5) return null;
            if (words.Length == 1 && l.Length < 4) return null;
            if (HeadingOf(l).Part != null) return null;
            if (words.Any(w => RoleWords.Contains(w.ToLowerInvariant().Trim('.')))) return null;

            // NAME IN CAPITALS reads as Name In Capitals
            if (l == l.ToUpperInvariant())
                l = CultureInfo.InvariantCulture.TextInfo.ToTitleCase(l.ToLowerInvariant());
            return Regex.Replace(l, @"\s+", " ");
        }

        private static string FirstPhone(List<string> lines)
        {
            foreach (var line in lines)
            {
                // dates and years are numbers too: only a run of 10 to 13 digits is a phone
                foreach (Match m in PhoneRx.Matches(line))
                {
                    var digits = new string(m.Value.Where(char.IsDigit).ToArray());
                    if (digits.Length is < 10 or > 13) continue;
                    if (RangeRx.IsMatch(m.Value)) continue;
                    var v = Regex.Replace(m.Value.Trim(), @"\s{2,}", " ");
                    return v.Length > 20 ? digits : v;
                }
            }
            return "";
        }

        private static List<string> FindLinks(string all)
        {
            var links = new List<string>();
            foreach (Match m in LinkRx.Matches(all))
            {
                var url = m.Value.TrimEnd('.', ')', ']');
                if (!url.StartsWith("http", StringComparison.OrdinalIgnoreCase)) url = "https://" + url;
                if (url.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) url = "https://" + url.Substring(7);
                if (url.Contains('@')) continue;
                if (!JobsRules.IsHttpsLink(url) || url.Length > 400) continue;
                if (links.Any(l => string.Equals(l, url, StringComparison.OrdinalIgnoreCase))) continue;
                links.Add(url);
                if (links.Count >= MaxLinks) break;
            }
            return links;
        }

        private static string FindCity(List<string> lines)
        {
            foreach (var line in lines)
            {
                var m = PlaceLabelRx.Match(StripBullet(line));
                if (m.Success)
                {
                    var city = CityFromAddress(m.Groups["v"].Value);
                    if (city.Length > 0) return city;
                }
            }

            // "Kochi, Kerala" among the contact pieces at the top
            foreach (var line in lines)
            {
                foreach (var piece in Regex.Split(line, @"\s[|•·]\s|\s{2,}|\|"))
                {
                    var p = piece.Trim();
                    if (EmailRx.IsMatch(p) || Regex.IsMatch(p, @"\d{6,}")) continue;
                    var parts = p.Split(',').Select(x => x.Trim()).Where(x => x.Length > 0).ToList();
                    for (var i = 1; i < parts.Count; i++)
                    {
                        if (States.Contains(Regex.Replace(parts[i].ToLowerInvariant(), @"[\d\-]", "").Trim()) && IsPlaceName(parts[i - 1]))
                            return parts[i - 1];
                    }
                }
            }
            return "";
        }

        /// <summary>The town of an address: the part before the state, or the last place-like part.</summary>
        private static string CityFromAddress(string address)
        {
            var parts = address.Split(',', '|').Select(x => Regex.Replace(x, @"\b\d{6}\b|-\s*\d+|pin\s*:?", "", RegexOptions.IgnoreCase).Trim()).Where(x => x.Length > 0).ToList();
            for (var i = parts.Count - 1; i >= 0; i--)
            {
                if (States.Contains(parts[i].ToLowerInvariant())) continue;
                if (IsPlaceName(parts[i])) return parts[i];
            }
            return "";
        }

        private static bool IsPlaceName(string value)
            => value.Length is >= 3 and <= 40 && Regex.IsMatch(value, @"^[\p{L}][\p{L} .\-]+$") && value.Split(' ').Length <= 3;

        private static DateTime? FindBirthDate(string all, DateTime today)
        {
            var m = DobRx.Match(all);
            if (!m.Success) return null;

            var raw = Regex.Replace(m.Groups["d"].Value, @"(\d)(st|nd|rd|th)\b", "$1", RegexOptions.IgnoreCase).Trim(' ', '.', ',');
            string[] formats =
            {
                "d/M/yyyy", "dd/MM/yyyy", "d-M-yyyy", "dd-MM-yyyy", "d.M.yyyy", "dd.MM.yyyy", "yyyy-MM-dd",
                "d MMMM yyyy", "d MMM yyyy", "dd MMMM yyyy", "dd MMM yyyy", "MMMM d, yyyy", "MMM d, yyyy", "MMMM d yyyy", "MMM d yyyy",
                "d-MMM-yyyy", "dd-MMM-yyyy", "d MMM, yyyy", "d MMMM, yyyy"
            };
            // the date is followed by other words on the same line: try the shortest start that parses
            var words = raw.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            for (var n = Math.Min(words.Length, 4); n >= 1; n--)
            {
                var candidate = string.Join(" ", words.Take(n)).Trim(' ', ',', '.');
                if (DateTime.TryParseExact(candidate, formats, CultureInfo.InvariantCulture, DateTimeStyles.AllowWhiteSpaces, out var d)
                    && d.Year >= 1940 && d < today.AddYears(-14))
                    return d.Date;
            }
            return null;
        }

        // ── dates ─────────────────────────────────────────────────────────────

        private static DateTime? MonthOf(string token, bool isEnd, DateTime today)
        {
            var t = token.Trim().ToLowerInvariant();
            var monthMatch = Regex.Match(t, "^(" + MonthNames + ")");
            var yearMatch = Regex.Match(t, @"(\d{4}|\d{2})$");
            int month, year;

            if (monthMatch.Success && yearMatch.Success)
            {
                month = MonthNumber(monthMatch.Value);
                year = FullYear(yearMatch.Value, today);
            }
            else if (Regex.Match(t, @"^(\d{1,2})[/\-.](\d{2}|\d{4})$") is { Success: true } numeric)
            {
                month = int.Parse(numeric.Groups[1].Value, CultureInfo.InvariantCulture);
                year = FullYear(numeric.Groups[2].Value, today);
            }
            else if (Regex.IsMatch(t, @"^(19|20)\d{2}$"))
            {
                // a year alone: a start is January, an end is December (never after this month)
                year = int.Parse(t, CultureInfo.InvariantCulture);
                month = isEnd ? 12 : 1;
            }
            else
                return null;

            if (month is < 1 or > 12 || year < 1950) return null;
            var value = new DateTime(year, month, 1);
            var thisMonth = new DateTime(today.Year, today.Month, 1);
            return value > thisMonth ? (isEnd ? thisMonth : null) : value;
        }

        private static int MonthNumber(string name)
            => Array.FindIndex(new[] { "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec" }, m => name.StartsWith(m, StringComparison.Ordinal)) + 1;

        private static int FullYear(string value, DateTime today)
        {
            var y = int.Parse(value, CultureInfo.InvariantCulture);
            if (value.Length == 4) return y;
            return y <= today.Year % 100 ? 2000 + y : 1900 + y;
        }

        private static bool IsOngoing(string token)
            => Regex.IsMatch(token, @"present|current|now|till|to\s+date|^date$|ongoing|continuing|working", RegexOptions.IgnoreCase);

        // ── work ──────────────────────────────────────────────────────────────

        private static List<ResumeExperienceDto> ReadExperience(List<string> section, DateTime today)
        {
            var list = new List<ResumeExperienceDto>();
            if (section.Count == 0) return list;

            // the lines that carry a period of time: each starts an entry
            var dated = new List<int>();
            for (var i = 0; i < section.Count; i++)
                if (RangeRx.IsMatch(section[i]) || SinceRx.IsMatch(section[i]))
                    dated.Add(i);
            if (dated.Count == 0) return list;

            var used = -1;
            for (var k = 0; k < dated.Count && list.Count < MaxExperience; k++)
            {
                var at = dated[k];

                // the header: the dated line, and up to two short lines above it that are not bullets of the last entry
                var header = new List<string>();
                var first = at;
                for (var i = at - 1; i > used && i >= at - 2; i--)
                {
                    if (IsBulletLine(section[i]) || section[i].Length > 90) break;
                    first = i;
                }
                for (var i = first; i <= at; i++) header.Add(section[i]);

                var next = k + 1 < dated.Count ? dated[k + 1] : section.Count;
                // the header of the next entry is not this entry's description
                var nextFirst = next;
                if (k + 1 < dated.Count)
                    for (var i = next - 1; i > at && i >= next - 2; i--)
                    {
                        if (IsBulletLine(section[i]) || section[i].Length > 90) break;
                        nextFirst = i;
                    }

                // a line under the date that is short and not a bullet may still be the title or the company
                var body = new List<string>();
                for (var i = at + 1; i < nextFirst; i++)
                {
                    var l = section[i];
                    if (body.Count == 0 && header.Count < 3 && !IsBulletLine(l) && l.Length <= 70 && !l.TrimEnd().EndsWith('.') && (HasWord(l, CompanyWords) || HasWord(l, RoleWords)))
                        header.Add(l);
                    else
                        body.Add(StripBullet(l));
                }
                used = nextFirst - 1;

                var entry = EntryFrom(header, today);
                entry.Description = Clip(string.Join("\n", body.Where(b => b.Length > 0)), 2000);
                if (entry.Title.Length == 0 && entry.Organisation.Length == 0) continue;
                list.Add(entry);
            }
            return list;
        }

        private static bool IsBulletLine(string line) => Bullet.IsMatch(line) && !Regex.IsMatch(line, @"^\d");

        private static bool HasWord(string text, string[] words)
        {
            var lower = " " + Regex.Replace(text.ToLowerInvariant(), @"[^a-z0-9.& ]", " ") + " ";
            return words.Any(w => lower.Contains(" " + w + " ") || lower.Contains(" " + w + ".") || (w.Contains(' ') && lower.Contains(w)));
        }

        private static ResumeExperienceDto EntryFrom(List<string> header, DateTime today)
        {
            var entry = new ResumeExperienceDto();
            var joined = string.Join(" | ", header);

            var range = RangeRx.Match(joined);
            if (range.Success)
            {
                entry.StartMonth = MonthOf(range.Groups["from"].Value, false, today);
                var to = range.Groups["to"].Value;
                if (IsOngoing(to)) entry.IsCurrent = true;
                else entry.EndMonth = MonthOf(to, true, today);
                joined = joined.Remove(range.Index, range.Length);
            }
            else if (SinceRx.Match(joined) is { Success: true } since)
            {
                entry.StartMonth = MonthOf(since.Groups["from"].Value, false, today);
                entry.IsCurrent = true;
                joined = joined.Remove(since.Index, since.Length);
            }

            // what is left: the title, the organisation, maybe a place, in any order
            joined = Regex.Replace(joined, @"\(\s*\)|\[\s*\]", " ");
            var pieces = Regex.Split(joined, @"\s+\|\s+|\s+at\s+|\s+@\s+|\s+[–—-]\s+|,\s+|\t|\s{2,}|\|")
                .Select(p => StripBullet(p).Trim(' ', ',', '(', ')', ':', '|', '-'))
                .Where(p => p.Length > 1 && !States.Contains(p.ToLowerInvariant()))
                .ToList();

            var org = pieces.FirstOrDefault(p => HasWord(p, CompanyWords));
            var title = pieces.FirstOrDefault(p => p != org && HasWord(p, RoleWords));

            if (title == null || org == null)
            {
                entry.Unsure = true;
                var rest = pieces.Where(p => p != org && p != title).ToList();
                title ??= rest.FirstOrDefault();
                org ??= rest.FirstOrDefault(p => p != title);
            }

            entry.Title = Clip(title ?? "", 200);
            entry.Organisation = Clip(org ?? "", 200);
            if (entry.StartMonth == null) entry.Unsure = true;
            return entry;
        }

        private static decimal? YearsOf(List<ResumeExperienceDto> list, DateTime today)
        {
            var thisMonth = new DateTime(today.Year, today.Month, 1);
            var spans = list.Where(e => e.StartMonth.HasValue)
                .Select(e => (From: e.StartMonth!.Value, To: e.IsCurrent || e.EndMonth == null ? thisMonth : e.EndMonth.Value))
                .Where(s => s.To >= s.From)
                .OrderBy(s => s.From)
                .ToList();
            if (spans.Count == 0) return null;

            // overlapping jobs are counted once
            var months = 0;
            DateTime? from = null, to = null;
            foreach (var s in spans)
            {
                if (from == null) { from = s.From; to = s.To; continue; }
                if (s.From <= to!.Value.AddMonths(1)) { if (s.To > to) to = s.To; continue; }
                months += Months(from.Value, to!.Value);
                from = s.From; to = s.To;
            }
            months += Months(from!.Value, to!.Value);
            return Math.Round(months / 12m, 1);

            static int Months(DateTime a, DateTime b) => (b.Year - a.Year) * 12 + b.Month - a.Month + 1;
        }

        // ── education ─────────────────────────────────────────────────────────

        private static List<ResumeEducationDto> ReadEducation(List<string> section, int currentYear)
        {
            var list = new List<ResumeEducationDto>();
            var block = new List<string>();

            void Flush()
            {
                if (block.Count == 0) return;
                var e = EducationFrom(block, currentYear);
                if (e != null && list.Count < MaxEducation) list.Add(e);
                block.Clear();
            }

            foreach (var raw in section)
            {
                var line = StripBullet(raw);
                if (line.Length == 0) continue;
                // a table header row is not an entry
                if (Regex.IsMatch(line, @"^(course|qualification|degree)\b.*\b(institution|university|board|year)", RegexOptions.IgnoreCase)) continue;

                var hasCourse = CourseWord.IsMatch(line);
                var blockHasCourse = block.Any(b => CourseWord.IsMatch(b));
                var blockHasInstitution = block.Any(b => InstitutionWord.IsMatch(b));
                if ((hasCourse && blockHasCourse) || (InstitutionWord.IsMatch(line) && !hasCourse && blockHasInstitution && blockHasCourse))
                    Flush();
                block.Add(line);
                if (block.Count >= 4) Flush();
            }
            Flush();
            return list;
        }

        private static ResumeEducationDto? EducationFrom(List<string> block, int currentYear)
        {
            var joined = string.Join(" | ", block);
            if (!CourseWord.IsMatch(joined) && !InstitutionWord.IsMatch(joined)) return null;

            var e = new ResumeEducationDto();
            var years = YearRx.Matches(joined).Select(m => int.Parse(m.Value, CultureInfo.InvariantCulture))
                .Where(y => y <= currentYear + 6).ToList();
            if (years.Count >= 2) { e.StartYear = Math.Min(years[0], years[1]); e.EndYear = Math.Max(years[0], years[1]); }
            else if (years.Count == 1) e.EndYear = years[0];
            if (e.StartYear > currentYear) e.StartYear = null;

            var grade = GradeRx.Match(joined);
            if (grade.Success) e.Grade = Clip(Regex.Replace(grade.Value, @"\s+", " "), 20);

            var clean = joined;
            if (grade.Success) clean = clean.Replace(grade.Value, " ");
            clean = RangeRx.Replace(clean, " ");
            clean = YearRx.Replace(clean, " ");
            clean = Regex.Replace(clean, @"(?i)\b(passed\s+out|pass(ing)?\s+year|year\s+of\s+passing|batch|percentage|marks|grade|score|cgpa|gpa)\b\s*[:\-]?", " ");

            var pieces = Regex.Split(clean, @"\s+\|\s+|\s+[–—-]\s+|,\s+|\s+from\s+|\s+at\s+|\t|\s{2,}|\|")
                .Select(p => p.Trim(' ', ',', '(', ')', ':', '-', '.'))
                .Where(p => p.Length > 1 && !States.Contains(p.ToLowerInvariant()))
                .ToList();

            var course = pieces.FirstOrDefault(p => CourseWord.IsMatch(p));
            var institution = pieces.FirstOrDefault(p => p != course && InstitutionWord.IsMatch(p));
            if (course == null || institution == null) e.Unsure = true;
            course ??= pieces.FirstOrDefault(p => p != institution);
            institution ??= pieces.FirstOrDefault(p => p != course && p.Length > 3) ?? "";

            // "B.Tech in Computer Science": the field after "in"
            var field = Regex.Match(course ?? "", @"^(?<c>.+?)\s+(?:in|of)\s+(?<f>[\p{L}&,.\s]{3,})$", RegexOptions.IgnoreCase);
            if (field.Success && CourseWord.IsMatch(field.Groups["c"].Value))
            {
                course = field.Groups["c"].Value.Trim();
                e.FieldOfStudy = Clip(field.Groups["f"].Value.Trim(), 200);
            }

            e.Course = Clip(course ?? "", 200);
            e.Institution = Clip(institution, 200);
            return e.Course.Length == 0 && e.Institution.Length == 0 ? null : e;
        }

        // ── skills and languages ──────────────────────────────────────────────

        private static List<string> ReadSkills(List<string> section)
        {
            var skills = new List<string>();
            foreach (var raw in section)
            {
                var line = StripBullet(raw);
                // "Software: Tally, Excel": the label is not a skill
                var colon = line.IndexOf(':');
                if (colon > 0 && colon < 40) line = line.Substring(colon + 1);

                foreach (var piece in Regex.Split(line, @"[,;|•·▪●]|\s{2,}|\s+and\s+|\s/\s"))
                {
                    var s = Regex.Replace(piece, @"\(.*?\)", "").Trim(' ', '.', '-', '–', '*');
                    if (s.Length is < 2 or > 40) continue;
                    if (s.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length > 4) continue;
                    if (skills.Any(x => string.Equals(x, s, StringComparison.OrdinalIgnoreCase))) continue;
                    skills.Add(s);
                    if (skills.Count >= MaxSkills) return skills;
                }
            }
            return skills;
        }

        private static List<ResumeLanguageDto> ReadLanguages(List<string> section, List<string> allLines)
        {
            var text = new List<string>(section);
            // "Languages known: English, Malayalam" inside personal details
            foreach (var l in allLines)
            {
                var m = Regex.Match(l, @"(?:languages?\s*(?:known)?|mother\s+tongue)\s*[:\-]\s*(.+)$", RegexOptions.IgnoreCase);
                if (m.Success) text.Add(l);
            }

            var found = new List<ResumeLanguageDto>();
            var names = string.Join("|", KnownLanguages);
            foreach (var line in text)
            {
                var lower = line.ToLowerInvariant();
                var tongue = lower.IndexOf("mother tongue", StringComparison.Ordinal);
                // in the order they are written
                var matches = Regex.Matches(line, @"(?<![\p{L}])(" + names + @")(?![\p{L}])", RegexOptions.IgnoreCase).ToList();
                for (var i = 0; i < matches.Count; i++)
                {
                    var at = matches[i];
                    var name = KnownLanguages.First(n => string.Equals(n, at.Value, StringComparison.OrdinalIgnoreCase));
                    var display = name == "Oriya" ? "Odia" : name == "Farsi" ? "Persian" : name;
                    if (found.Any(f => f.Name == display)) continue;

                    // the level written right after it, up to the next separator or language
                    var stop = i + 1 < matches.Count ? matches[i + 1].Index : lower.Length;
                    var near = lower.Substring(at.Index + at.Length, stop - at.Index - at.Length);
                    var sep = near.IndexOfAny(new[] { ',', ';', '|' });
                    if (sep >= 0) near = near.Substring(0, sep);
                    var level = Regex.IsMatch(near, "native|mother") || (tongue >= 0 && tongue < at.Index && at.Index - tongue < 20) ? "Native"
                        : Regex.IsMatch(near, "basic|beginner|elementary") ? "Basic"
                        : Regex.IsMatch(near, "intermediate|working|conversational|moderate") ? "Intermediate"
                        : "Fluent";
                    found.Add(new ResumeLanguageDto { Name = display, Level = level });
                    if (found.Count >= MaxLanguages) return found;
                }
            }
            return found;
        }
    }
}
