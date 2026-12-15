using EncryptzBL.Common.Jobs;

namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// The application a call about jobs comes from: HR &amp; Payroll when its pages send the
    /// header X-Hiring-App: HR, Job Consultancy otherwise. The header only chooses which
    /// application's access is checked (HiringAccess) and which jobs are worked on: a person
    /// without that application is refused, whatever the header says.
    /// </summary>
    public sealed class HttpHiringAppContext : IHiringAppContext
    {
        private readonly IHttpContextAccessor _http;

        public HttpHiringAppContext(IHttpContextAccessor http) => _http = http;

        public HiringApp Current => Of(_http.HttpContext);

        public static HiringApp Of(HttpContext? context)
            => HiringAccess.FromHeader(context?.Request.Headers[HiringAccess.Header].ToString());
    }
}
