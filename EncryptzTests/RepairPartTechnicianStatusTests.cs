using System.Reflection;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using Microsoft.AspNetCore.Authorization;
using Xunit;

namespace EncryptzTests
{
    public class RepairPartTechnicianStatusTests
    {
        [Fact]
        public void Technician_status_update_action_enables_technician_menu_right_access()
        {
            var action = typeof(RepairPartController).GetMethod(nameof(RepairPartController.UpdateStatus))!;
            var menuRight = action.GetCustomAttribute<MenuRightAttribute>();

            Assert.NotNull(menuRight);
            Assert.True(menuRight.AllowTechnician);
            Assert.Null(action.GetCustomAttribute<AuthorizeAttribute>());
        }
    }
}
