using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Crm
{
    /// <summary>
    /// What the CRM lets a sales person write: leads, follow-ups, status changes and quotations.
    /// Every Problem method returns the sentence that is shown, or null when the entry is fine, and
    /// trims the entry. Who may write it is checked in the database procedures.
    /// </summary>
    public static class CrmRules
    {
        public static readonly string[] LeadStatuses = { "New", "Contacted", "Qualified", "Quotation", "Negotiation", "Converted", "Lost" };
        public static readonly string[] FollowUpTypes = { "Phone Call", "Meeting", "Site Visit", "WhatsApp", "Email", "Other" };
        public static readonly string[] Priorities = { "Low", "Medium", "High" };
        /// <summary>The GST rates in force (GST 2.0, the HSN master's list): an old product or spare part takes the rate of its HSN.</summary>
        public static readonly decimal[] GstRates = Finance.HsnRules.Rates;
        public static readonly string GstRatesText = "GST rate must be one of 0, 0.1, 0.25, 1.5, 3, 5, 6, 12, 18, 28 or 40 percent";

        /// <summary>The product search: products only (default), products and spare parts, or spare parts only.</summary>
        public const string ProductKindAll = "all";
        public const string ProductKindSpares = "spares";

        /// <summary>
        /// Products and spare parts as one list by name (a spare part sits among the products, not at
        /// the end); a product comes before a spare part of the same name.
        /// </summary>
        public static List<CrmProductDto> ByName(IEnumerable<CrmProductDto> products, IEnumerable<CrmProductDto> spares)
            => products.Select(p => (p, spare: 0)).Concat(spares.Select(s => (p: s, spare: 1)))
                .OrderBy(x => T(x.p.ProductName), StringComparer.OrdinalIgnoreCase).ThenBy(x => x.spare)
                .Select(x => x.p).ToList();

        private const decimal MaxAmount = 1_000_000_000m;

        private static readonly Regex Email = new(@"^[^\s@<>""']+@[^\s@<>""']+\.[^\s@<>""'.]{2,}\z", RegexOptions.CultureInvariant);
        private static readonly Regex Mobile = new(@"^[6-9][0-9]{9}\z", RegexOptions.CultureInvariant);

        private static string T(string? s) => (s ?? "").Trim();

        private static string? Pick(string[] list, string? value)
            => list.FirstOrDefault(x => string.Equals(x, T(value), StringComparison.OrdinalIgnoreCase));

        /// <summary>A mobile as its 10 digits (spaces, dashes and a +91 / 91 / 0 prefix removed); the text itself when it does not fit.</summary>
        public static string NormaliseMobile(string? mobile)
        {
            var s = T(mobile);
            var digits = new string(s.Where(char.IsAsciiDigit).ToArray());
            if (s.StartsWith("+91") && digits.Length == 12) digits = digits.Substring(2);
            else if (digits.Length == 12 && digits.StartsWith("91")) digits = digits.Substring(2);
            else if (digits.Length == 11 && digits.StartsWith("0")) digits = digits.Substring(1);
            return Mobile.IsMatch(digits) ? digits : s;
        }

        /// <param name="mobileOptional">true for a quotation's new customer: the mobile may be left empty (a given one must still be valid).</param>
        /// <summary>
        /// The customer changed on a draft quotation: tidied like a lead (name in capitals, mobile as 10 digits);
        /// the mobile may be empty only for a customer that has none (the procedure checks that).
        /// </summary>
        public static string? QuotationCustomerProblem(QuotationCustomerDto? c)
        {
            if (c == null) return "Nothing to save";
            c.ContactName = T(c.ContactName).ToUpperInvariant();
            c.Mobile = NormaliseMobile(c.Mobile);
            c.Email = T(c.Email);
            c.Address = T(c.Address);
            c.City = T(c.City);
            c.State = T(c.State);
            c.PinCode = T(c.PinCode);

            if (c.ContactName.Length == 0) return "Enter the name of the customer";
            if (c.ContactName.Length > 200) return "The name is too long";
            if (c.Mobile.Length > 0 && !Mobile.IsMatch(c.Mobile)) return "Enter a valid 10-digit mobile number";
            if (c.Email.Length > 0 && (c.Email.Length > 256 || !Email.IsMatch(c.Email))) return "Enter a valid e-mail address";
            if (c.Address.Length > 500) return "The address is too long";
            if (c.City.Length > 100 || c.State.Length > 100) return "The city or the state is too long";
            if (c.PinCode.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(c.PinCode, "^[0-9]{6}$")) return "PIN code must be 6 digits";
            return null;
        }

        public static string? LeadProblem(LeadSaveDto? l, bool mobileOptional = false)
        {
            if (l == null) return "Nothing to save";

            l.ContactName = T(l.ContactName).ToUpperInvariant();
            l.Mobile = NormaliseMobile(l.Mobile);
            if (l.ProductMasterId <= 0) l.ProductMasterId = null;
            l.Email = T(l.Email);
            l.Address = T(l.Address);
            l.City = T(l.City);
            l.State = T(l.State);
            l.PinCode = T(l.PinCode);
            l.Landmark = T(l.Landmark);
            l.ProductCategory = T(l.ProductCategory);
            l.ModelRequirement = T(l.ModelRequirement);
            l.Remarks = T(l.Remarks);

            if (l.ContactName.Length == 0) return "Enter the contact name";
            if (l.ContactName.Length > 200) return "The name is too long";
            if (!(mobileOptional && l.Mobile.Length == 0) && !Mobile.IsMatch(l.Mobile)) return "Enter a valid 10-digit mobile number";
            if (l.Email.Length > 0 && (l.Email.Length > 256 || !Email.IsMatch(l.Email))) return "Enter a valid e-mail address";
            if (l.Address.Length > 500) return "The address is too long";
            if (l.City.Length > 100 || l.State.Length > 100 || l.ProductCategory.Length > 100) return "The city, the state or the product is too long";
            if (l.PinCode.Length > 10) return "The pin code is too long";
            if (l.Landmark.Length > 200) return "The landmark is too long";
            if (l.ModelRequirement.Length > 500) return "The requirement is too long";
            if (l.Remarks.Length > 2000) return "The remarks are too long";
            if (l.EstimatedQty is < 1) return "The quantity must be at least 1";

            var priority = Pick(Priorities, l.Priority);
            if (T(l.Priority).Length > 0 && priority == null) return "Choose the priority from the list";
            l.Priority = priority ?? "Medium";
            return null;
        }

        public static string? FollowUpProblem(FollowUpSaveDto? f)
        {
            if (f == null) return "Nothing to save";

            var type = Pick(FollowUpTypes, f.Type);
            if (type == null) return "Choose the type of follow-up from the list";
            f.Type = type;
            f.Notes = T(f.Notes);
            f.NextAction = T(f.NextAction);
            f.Remarks = T(f.Remarks);

            if (f.Notes.Length > 2000) return "The notes are too long";
            if (f.NextAction.Length > 500) return "The next action is too long";
            if (f.Remarks.Length > 1000) return "The remarks are too long";
            if (f.NextFollowUpAt.HasValue && f.NextFollowUpAt.Value < f.FollowUpAt) return "The next follow-up cannot be before this one";
            return null;
        }

        /// <summary>
        /// A change of status by hand. Converted only comes from converting the lead to a sales order and is
        /// read-only after; Lost is read-only too, but a manager may reopen it. Lost needs a reason.
        /// </summary>
        public static string? StatusChangeProblem(string from, StatusChangeDto? to, bool isManager)
        {
            if (to == null) return "Nothing to save";
            var target = Pick(LeadStatuses, to.Status);
            if (target == null) return "Choose the status from the list";
            to.Status = target;
            to.Note = T(to.Note);
            if (to.Note.Length > 1000) return "The note can have at most 1000 characters";

            var current = Pick(LeadStatuses, from) ?? T(from);
            if (current == "Converted") return "A converted lead cannot be changed";
            if (target == "Converted") return "A lead becomes Converted only when it is converted to a sales order";
            if (current == "Lost")
            {
                if (!isManager) return "Only a manager can reopen a lost lead";
            }
            if (target == "Lost" && to.LostReasonId is null or <= 0) return "Choose why the lead was lost";
            return null;
        }

        /// <summary>The first follow-up of a New lead makes it Contacted; null when the status stays.</summary>
        public static string? AutoStatusAfterFollowUp(string current)
            => string.Equals(T(current), "New", StringComparison.OrdinalIgnoreCase) ? "Contacted" : null;

        /// <summary>Sending a quotation moves a lead to Quotation only when it is earlier in the flow (New, Contacted, Qualified).</summary>
        public static string? AutoStatusAfterQuoteSent(string current)
        {
            var i = Array.FindIndex(LeadStatuses, s => string.Equals(s, T(current), StringComparison.OrdinalIgnoreCase));
            return i >= 0 && i < Array.IndexOf(LeadStatuses, "Quotation") ? "Quotation" : null;
        }

        public const int MaxOptionalItems = 30;

        /// <summary>
        /// The IF REQUIRED parts of a quotation or of Print Settings, one per line:
        /// Description | Price | Quantity and unit (the quantity may be left out).
        /// </summary>
        public static string? OptionalItemsProblem(string? text)
        {
            if (string.IsNullOrWhiteSpace(text)) return null;
            if (text.Length > 4000) return "The additional parts are too long";
            var lines = text.Replace("\r\n", "\n").Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0).ToList();
            if (lines.Count > MaxOptionalItems) return $"Up to {MaxOptionalItems} additional parts can be listed";
            for (var i = 0; i < lines.Count; i++)
            {
                var n = i + 1;
                var cells = lines[i].Split('|').Select(c => c.Trim()).ToArray();
                if (cells.Length is < 2 or > 3) return $"Additional part {n}: write it as Description | Price | Quantity";
                if (cells[0].Length == 0) return $"Additional part {n} needs a description";
                if (cells[0].Length > 200) return $"Additional part {n}: the description is too long";
                var price = cells[1].Replace(",", "").Replace("₹", "").Trim();
                if (!decimal.TryParse(price, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var rate)
                    || rate < 0 || rate > MaxAmount)
                    return $"Additional part {n} needs a price";
                if (cells.Length == 3 && cells[2].Length > 30) return $"Additional part {n}: the quantity is too long";
            }
            return null;
        }

        /// <summary>Only a Draft quotation is changed; a sent one is revised into a new revision.</summary>
        public static string? QuotationEditProblem(string? status)
            => string.Equals(T(status), "Draft", StringComparison.OrdinalIgnoreCase)
                ? null : "Only a draft quotation can be changed. Revise it instead";

        public static string? QuotationProblem(QuotationSaveDto? q)
        {
            if (q == null) return "Nothing to save";
            q.Terms = T(q.Terms);
            if (q.Terms.Length > 4000) return "The terms are too long";
            q.WarrantyText = T(q.WarrantyText);
            if (q.WarrantyText.Length > 4000) return "The warranty is too long";
            if (q.OptionalItems != null)
            {
                q.OptionalItems = string.Join("\n", q.OptionalItems.Replace("\r\n", "\n").Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0));
                var parts = OptionalItemsProblem(q.OptionalItems);
                if (parts != null) return parts;
            }
            q.ReferenceNo = T(q.ReferenceNo);
            q.CustomerGstin = T(q.CustomerGstin).ToUpperInvariant();
            q.DeliveryAddress = T(q.DeliveryAddress);
            if (q.DeliveryAddress.Length > 500) return "The delivery address is too long";
            if (q.ReferenceNo.Length > 100) return "The quotation reference is too long";
            if (q.CustomerGstin.Length > 20) return "The GSTIN is too long";
            if (q.PaymentDueDate.HasValue && q.PaymentDueDate.Value.Date < q.QuoteDate.Date) return "The payment due date cannot be before the quotation date";
            if (q.Items == null || q.Items.Count == 0) return "Add at least one product line";
            if (q.ValidUntil.HasValue && q.ValidUntil.Value.Date < q.QuoteDate.Date) return "The quotation cannot be valid until a date before it is dated";

            foreach (var i in q.Items)
            {
                i.ProductName = T(i.ProductName);
                i.HsnSac = T(i.HsnSac);
                if (i.ProductName.Length == 0) return "Enter the product on every line";
                if (i.ProductName.Length > 200 || i.HsnSac.Length > 20) return "The product or the HSN is too long";
                if (i.Qty < 1) return "The quantity must be at least 1";
                if (i.Rate < 0 || i.Rate > MaxAmount || Math.Round(i.Rate, 2) != i.Rate) return "Enter the rate as an amount with at most 2 decimals";
                if (Math.Round(i.DiscountAmount, 2) != i.DiscountAmount) return "Enter the discount as an amount with at most 2 decimals";
                if (i.DiscountAmount < 0 || i.DiscountAmount > i.Qty * i.Rate) return "The discount cannot exceed the line amount";
                if (!GstRates.Contains(i.GstPercent)) return GstRatesText;
                if (i.WarrantyMonths < 0 || i.WarrantyMonths > 120) return "Warranty is from 0 to 120 months";
            }
            return null;
        }

        /// <summary>
        /// Fills each item's amounts and returns the totals, exactly as sp_SalesOrder_Save does: taxable = qty x rate - discount,
        /// GST = ROUND(taxable x percent / 100, 2) (half away from zero, as SQL), intra-state CGST = ROUND(gst / 2, 2) and
        /// SGST = gst - CGST, inter-state all IGST. With pricesIncludeGst the line amount already holds the GST:
        /// taxable = ROUND(amount x 100 / (100 + percent), 2), GST = amount - taxable, so the total stays what was quoted.
        /// </summary>
        public static QuoteTotals Totals(IEnumerable<QuotationItemDto> items, bool isInterState, bool pricesIncludeGst = false)
        {
            var list = items.ToList();
            foreach (var i in list)
            {
                var lineAmount = i.Qty * i.Rate - i.DiscountAmount;
                if (pricesIncludeGst)
                {
                    i.TaxableAmount = Math.Round(lineAmount * 100m / (100m + i.GstPercent), 2, MidpointRounding.AwayFromZero);
                    i.GstAmount = lineAmount - i.TaxableAmount;
                }
                else
                {
                    i.TaxableAmount = lineAmount;
                    i.GstAmount = Math.Round(i.TaxableAmount * i.GstPercent / 100m, 2, MidpointRounding.AwayFromZero);
                }
                i.LineTotal = i.TaxableAmount + i.GstAmount;
            }

            var gst = list.Sum(i => i.GstAmount);
            var cgst = isInterState ? 0m : Math.Round(gst / 2m, 2, MidpointRounding.AwayFromZero);
            var taxable = list.Sum(i => i.TaxableAmount);
            return new QuoteTotals
            {
                SubTotal = list.Sum(i => i.Qty * i.Rate),
                DiscountTotal = list.Sum(i => i.DiscountAmount),
                TaxableTotal = taxable,
                CGST = cgst,
                SGST = isInterState ? 0m : gst - cgst,
                IGST = isInterState ? gst : 0m,
                GrandTotal = taxable + gst,
            };
        }

        // ── convert to sale ───────────────────────────────────────────────────

        private const string ChooseOneCustomer = "More than one customer has this mobile. Choose one";

        /// <summary>Two mobiles are the same when both are valid and equal after NormaliseMobile.</summary>
        public static bool SameMobile(string? a, string? b)
        {
            var x = NormaliseMobile(a);
            return Mobile.IsMatch(x) && x == NormaliseMobile(b);
        }

        /// <summary>
        /// Whether a lead and its quotation can become a sales order: an open lead in Quotation or Negotiation
        /// without an order, and the latest draft or sent revision of a quotation of that lead.
        /// </summary>
        public static string? ConvertProblem(LeadDetailDto? lead, QuotationDto? q)
        {
            if (lead == null) return "Lead not found";
            if (q == null || q.LeadId != lead.LeadId) return "Quotation not found";
            if (lead.SalesOrderId.HasValue) return "This lead already has a sales order";
            var status = Pick(LeadStatuses, lead.Status);
            if (status != "Quotation" && status != "Negotiation") return "Only a lead in Quotation or Negotiation can be converted";
            if (string.Equals(T(q.Status), "Superseded", StringComparison.OrdinalIgnoreCase) || !q.IsLatest)
                return "This quotation was revised. Convert the latest revision";
            if (!string.Equals(T(q.Status), "Draft", StringComparison.OrdinalIgnoreCase) && !string.Equals(T(q.Status), "Sent", StringComparison.OrdinalIgnoreCase))
                return "Only a draft or sent quotation can be converted";
            if (q.Items == null || q.Items.Count == 0) return "The quotation has no product lines";
            return null;
        }

        public static string? ConvertRequestProblem(ConvertRequestDto? r)
        {
            if (r == null) return "Nothing to save";
            if (r.QuotationId <= 0) return "Choose the quotation to convert";
            r.PaymentMode = T(r.PaymentMode);
            if (r.PaymentMode.Length > 30) return "The payment mode is too long";
            r.Comment = T(r.Comment);
            if (r.Comment.Length > 1000) return "The comment is too long";
            if (r.OrderDate == default) return "Enter the order date";
            return null;
        }

        /// <summary>With several customers on the lead's mobile the user picks one; with one or none nothing is asked.</summary>
        public static string? CustomerChoiceProblem(int matches, int? chosen)
            => matches > 1 && chosen is null or <= 0 ? ChooseOneCustomer : null;

        /// <summary>As above, and a chosen customer must be one of the matches.</summary>
        public static string? CustomerChoiceProblem(IReadOnlyCollection<int> matchIds, int? chosen)
        {
            if (chosen is > 0 && !matchIds.Contains(chosen.Value)) return "Choose one of the customers that have this mobile";
            return CustomerChoiceProblem(matchIds.Count, chosen);
        }

        /// <summary>
        /// The sales order made from a lead and its quotation: the quotation lines unchanged, ReferenceNo the quotation
        /// number and revision (QT-0007/R2), the lead's mobile and address, IsInterState, PricesIncludeGst and the delivery address from the quotation, and
        /// Notes "From lead LD-0012". sp_SalesOrder_Save works out the amounts again, as for any bill.
        /// </summary>
        public static SalesOrderSaveDto BuildOrder(LeadDetailDto lead, QuotationDto q, int customerId, ConvertRequestDto req)
            => new()
            {
                SalesOrderId = 0,
                CustomerId = customerId,
                OrderDate = req.OrderDate.Date,
                PaymentMode = T(req.PaymentMode),
                ReferenceNo = $"{q.QuotationNo}/R{q.RevisionNo}",
                ContactNumber = lead.Mobile,
                BillingAddress = lead.Address,
                City = lead.City,
                State = lead.State,
                PinCode = lead.PinCode,
                DeliveryAddress = q.DeliveryAddress,
                IsInterState = q.IsInterState,
                PricesIncludeGst = q.PricesIncludeGst,
                Notes = string.IsNullOrWhiteSpace(req.Comment) ? $"From lead {lead.LeadNo}" : $"From lead {lead.LeadNo}\n{T(req.Comment)}",
                Terms = q.Terms,
                WarrantyText = q.WarrantyText,
                Items = OrderItemsOf(q)
            };

        /// <summary>
        /// A later revision of an accepted quotation put on its sales order (not billed or despatched): the lines, GST mode,
        /// delivery address, terms, warranty and GSTIN come from the revision; the order keeps its number, customer, date,
        /// payment, contact, billing address and notes. The reference names the revision.
        /// </summary>
        public static SalesOrderSaveDto BuildOrderChange(SalesOrderHeaderDto order, QuotationDto q)
            => new()
            {
                SalesOrderId = order.SalesOrderId,
                CustomerId = order.CustomerId,
                OrderDate = order.OrderDate.Date,
                PaymentMode = order.PaymentMode,
                PaymentDueDate = order.PaymentDueDate,
                ReferenceNo = $"{q.QuotationNo}/R{q.RevisionNo}",
                // the customer's details as the quotation has them now (changed with Edit on the quotation); empty keeps the order's
                ContactNumber = Or(q.Mobile, order.ContactNumber),
                GSTIN = string.IsNullOrWhiteSpace(q.CustomerGstin) ? order.GSTIN : q.CustomerGstin,
                BillingAddress = Or(q.Address, order.BillingAddress),
                City = Or(q.City, order.City),
                State = Or(q.State, order.State),
                PinCode = Or(q.PinCode, order.PinCode),
                DeliveryAddress = q.DeliveryAddress,
                IsInterState = q.IsInterState,
                PricesIncludeGst = q.PricesIncludeGst,
                Notes = order.Notes,
                Terms = q.Terms,
                WarrantyText = q.WarrantyText,
                Items = OrderItemsOf(q)
            };

        private static string? Or(string? first, string? fallback) => string.IsNullOrWhiteSpace(first) ? fallback : first.Trim();

        private static List<SalesOrderItemSaveDto> OrderItemsOf(QuotationDto q)
            => q.Items.Select(i => new SalesOrderItemSaveDto
            {
                ProductMasterId = i.ProductMasterId,
                ProductName = i.ProductName,
                HsnSac = i.HsnSac,
                Qty = i.Qty,
                Rate = i.Rate,
                DiscountAmount = i.DiscountAmount,
                GstPercent = i.GstPercent,
                WarrantyMonths = i.WarrantyMonths
            }).ToList();

        /// <summary>part as a percentage of whole to one decimal; 0 when there is no whole.</summary>
        public static decimal Percent(int part, int whole)
            => whole <= 0 ? 0m : Math.Round(100m * part / whole, 1, MidpointRounding.AwayFromZero);
    }
}
