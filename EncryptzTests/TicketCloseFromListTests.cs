using System.Reflection;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.Infrastructure.Complients.Modules;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Close from the Tickets list: only a ticket whose work is completed, by the back office.</summary>
    public class TicketCloseFromListTests
    {
        [Theory]
        [InlineData("WorkCompleted")]
        [InlineData(" workcompleted ")]
        [InlineData("PendingConfirmation")]
        public void A_ticket_with_the_work_done_can_be_closed(string status)
            => Assert.Null(ComplaintService.CloseProblem(status));

        [Theory]
        [InlineData("New")]
        [InlineData("Assigned")]
        [InlineData("InProgress")]
        [InlineData("OnHold")]
        [InlineData("Cancelled")]
        [InlineData("")]
        [InlineData(null)]
        public void Any_other_ticket_is_refused_with_its_status(string? status)
        {
            var problem = ComplaintService.CloseProblem(status);
            Assert.NotNull(problem);
            Assert.StartsWith("Only a ticket with the work completed can be closed", problem);
        }

        [Fact]
        public void A_closed_ticket_says_so()
            => Assert.Equal("This ticket is already closed.", ComplaintService.CloseProblem("Closed"));

        [Fact]
        public void Close_needs_the_edit_right_of_the_tickets_list_and_no_technician()
        {
            var m = typeof(ComplaintController).GetMethod(nameof(ComplaintController.Close))!;
            var right = m.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal("/complaints/list", right.MenuPath);
            Assert.Equal(MenuRightKind.Edit, right.Right);
            Assert.False(right.AllowTechnician);
            Assert.Equal("{id}/close", m.GetCustomAttribute<HttpPostAttribute>()!.Template);
        }
    }
}
