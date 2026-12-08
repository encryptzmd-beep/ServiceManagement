using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 58: a tenant whose database is not on its server is removed (Deleted, nothing dropped).</summary>
    public class TenantRemoveTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "58_Tenant_Remove.sql"));

        [Theory]
        [InlineData("Provisioning", "EZ_TEN_X", "db1", "ez", TenantDatabaseProbe.NotSure)]      // being built: never
        [InlineData("None", "", "", "", TenantDatabaseProbe.Missing)]                           // never built: nothing there
        [InlineData("Failed", "", "", "", TenantDatabaseProbe.Missing)]
        [InlineData("Ready", "", "", "", TenantDatabaseProbe.NotSure)]                          // ready without a name: odd, do not guess
        [InlineData("Ready", "EZ_TEN_X", "", "ez", TenantDatabaseProbe.NotSure)]                // cannot be asked
        [InlineData("Ready", "EZ_TEN_X", "db1", "ez", TenantDatabaseProbe.Unknown)]             // ask the server
        public void What_is_known_without_asking_the_server(string prov, string db, string server, string user, string expected)
            => Assert.Equal(expected, TenantDatabaseProbe.Decide(prov, db, server, user));

        [Fact]
        public void Only_a_database_the_server_says_is_gone_can_be_removed_and_then_delete_is_refused()
        {
            TenantDeleteInfo Info(string status) => new() { Status = status, Blocked = "Set the backup folder first (Maintenance and backups, or the database server)." };

            var gone = Info("Active");
            TenantDeleteService.ApplyProbe(gone, false);
            Assert.True(gone.CanRemove);
            Assert.Equal(TenantDeleteService.RemoveInstead, gone.Blocked);

            foreach (var answer in new bool?[] { true, null })
            {
                var i = Info("Active");
                TenantDeleteService.ApplyProbe(i, answer);
                Assert.False(i.CanRemove);
                Assert.StartsWith("Set the backup folder", i.Blocked);
            }

            var deleting = Info("Deleting");
            TenantDeleteService.ApplyProbe(deleting, false);
            Assert.False(deleting.CanRemove);
            Assert.True(TenantDeleteService.MayClose("DeleteFailed"));
            Assert.False(TenantDeleteService.MayClose("Deleted"));
        }

        [Fact]
        public void Remove_needs_tenants_delete_and_the_emailed_code()
        {
            var m = typeof(PlatformTenantDeleteController).GetMethod(nameof(PlatformTenantDeleteController.Remove))!;
            Assert.Equal("tenants.delete", m.GetCustomAttribute<PlatformPermissionAttribute>()!.Permission);
            Assert.NotNull(m.GetCustomAttribute<PlatformStepUpAttribute>());
            Assert.Equal("{companyId:int}/remove", m.GetCustomAttribute<HttpPostAttribute>()!.Template);
        }

        [Fact]
        public void The_procedure_closes_the_tenant_and_drops_nothing()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|DATABASE)\b|\bDELETE\s+FROM\b", sql);
            Assert.Contains("OBJECT_ID('dbo.CompanyOnboarding') IS NULL", sql);
            var proc = Regex.Match(sql, @"CREATE OR ALTER PROCEDURE dbo\.sp_TenantRemove_Request\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;
            Assert.Contains("@Status NOT IN (N'Active', N'Suspended', N'DeleteFailed')", proc);
            Assert.Contains("Type the company code exactly to confirm.", proc);
            Assert.Contains("N'Provisioning'", proc);
            Assert.Contains("SET Status = N'Deleted', IsActive = 0", proc);
            Assert.Contains("EntitlementVersion = EntitlementVersion + 1", proc);
            Assert.Contains("N'tenant.remove'", proc);
            Assert.Contains("INSERT INTO dbo.CompanyStatusEvents", proc);
        }
    }
}
