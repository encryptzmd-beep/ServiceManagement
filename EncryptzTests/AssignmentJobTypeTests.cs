using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Technician.Modules;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The dashboard splits the active assignments into service and installation by their ticket.</summary>
    public class AssignmentJobTypeTests
    {
        [Theory]
        [InlineData("Installation", "Installation")]
        [InlineData(" installation ", "Installation")]
        [InlineData("Service", "Service")]
        [InlineData("Repair", "Service")]
        [InlineData("", "Service")]
        [InlineData(null, "Service")]
        public void Installation_only_when_the_nature_of_job_says_so_as_in_the_tickets_list(string? nature, string expected)
            => Assert.Equal(expected, TechnicianService.JobTypeOf(nature));

        [Fact]
        public void The_assignment_carries_its_job_type()
            => Assert.NotNull(typeof(ActiveAssignmentDto).GetProperty(nameof(ActiveAssignmentDto.JobType)));
    }
}
