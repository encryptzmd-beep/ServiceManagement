namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// DB maintenance in the platform console (MainDB 81): what an update runs, and the tools that may
    /// run on one company database. Kept free of the database so it is tested on its own.
    /// </summary>
    public static class DbMaintenanceRules
    {
        public const string UpTo = "UpTo", Published = "Published", WithDrafts = "WithDrafts";
        public static readonly IReadOnlyList<string> Modes = new[] { UpTo, Published, WithDrafts };

        /// <summary>Most companies one update is started on (the console lists up to 2,000).</summary>
        public const int MaxCompanies = 2000;

        /// <summary>A tool may run for this long (a rebuild of a big database is slow).</summary>
        public const int ToolTimeoutSeconds = 900;

        /// <summary>What is wrong with an update before it is sent to the database; null when nothing.</summary>
        public static string? StartProblem(string? mode, int? upToNumber, IReadOnlyCollection<int>? companyIds)
        {
            if (mode == null || !Modes.Contains(mode)) return "Choose what to run.";
            if (mode == UpTo && (upToNumber ?? 0) < 1) return "Type the number of the last script to run.";
            var ids = companyIds?.Where(id => id > 0).Distinct().Count() ?? 0;
            if (ids == 0) return "Choose at least one company with a database.";
            if (ids > MaxCompanies) return $"Choose at most {MaxCompanies:N0} companies at a time.";
            return null;
        }

        /// <summary>The tested drafts an update with drafts publishes first, oldest first (each gets the next number).</summary>
        public static IReadOnlyList<int> DraftsToPublish(IEnumerable<(int ScriptId, string Status, bool Tested)> scripts)
            => scripts.Where(s => s.Status == "Draft" && s.Tested).Select(s => s.ScriptId).OrderBy(id => id).ToList();

        // ── tools ──

        public const string FileSizes = "file_sizes", Reorganize = "reorganize_indexes", Rebuild = "rebuild_indexes",
                            ShrinkData = "shrink_data", ShrinkLog = "shrink_log";
        public static readonly IReadOnlyList<string> Tools = new[] { FileSizes, Reorganize, Rebuild, ShrinkData, ShrinkLog };

        /// <summary>The tools that change the database (they ask for the e-mailed code). File sizes only reads.</summary>
        public static bool Changes(string tool) => tool != FileSizes;

        /// <summary>
        /// The fixed T-SQL of a tool. No text from the request goes into it: it runs in the company's
        /// own database (the connection names it), on every user table there.
        /// </summary>
        public static string? Sql(string? tool) => tool switch
        {
            Reorganize => @"
DECLARE @sql NVARCHAR(MAX) = N'';
SELECT @sql += N'ALTER INDEX ALL ON ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) + N' REORGANIZE;' + CHAR(10)
FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE t.is_ms_shipped = 0 AND EXISTS (SELECT 1 FROM sys.indexes i WHERE i.object_id = t.object_id AND i.index_id > 0);
EXEC sys.sp_executesql @sql;
SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0;",
            Rebuild => @"
DECLARE @sql NVARCHAR(MAX) = N'';
SELECT @sql += N'ALTER INDEX ALL ON ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) + N' REBUILD;' + CHAR(10)
FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE t.is_ms_shipped = 0 AND EXISTS (SELECT 1 FROM sys.indexes i WHERE i.object_id = t.object_id AND i.index_id > 0);
EXEC sys.sp_executesql @sql;
SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0;",
            ShrinkData => @"
DBCC SHRINKDATABASE (0, 10) WITH NO_INFOMSGS;
SELECT COUNT(*) FROM sys.database_files WHERE type = 0;",
            ShrinkLog => @"
CHECKPOINT;
DECLARE @id INT = (SELECT TOP 1 file_id FROM sys.database_files WHERE type = 1);
DBCC SHRINKFILE (@id, 1) WITH NO_INFOMSGS;
SELECT COUNT(*) FROM sys.database_files WHERE type = 1;",
            FileSizes => @"
SELECT name AS LogicalName, type_desc AS TypeDesc, physical_name AS PhysicalName,
       CAST(size / 128.0 AS DECIMAL(18, 1)) AS SizeMb,
       CAST(ISNULL(FILEPROPERTY(name, 'SpaceUsed'), 0) / 128.0 AS DECIMAL(18, 1)) AS UsedMb
FROM sys.database_files ORDER BY type, file_id;",
            _ => null
        };

        /// <summary>What the console says after a tool worked.</summary>
        public static string Done(string tool, int count) => tool switch
        {
            Reorganize => $"Indexes reorganized on {count} tables.",
            Rebuild => $"Indexes rebuilt on {count} tables.",
            ShrinkData => "Data files shrunk (10% free space kept).",
            ShrinkLog => "Log file shrunk.",
            _ => "Done."
        };

        /// <summary>The label of a tool in the console and the audit log.</summary>
        public static string Label(string tool) => tool switch
        {
            FileSizes => "File sizes",
            Reorganize => "Reorganize indexes",
            Rebuild => "Rebuild indexes",
            ShrinkData => "Shrink data",
            ShrinkLog => "Shrink log",
            _ => tool
        };
    }
}
