# Billing Transfer Automation Portal — Demo Script

## Opening (30 seconds)

"AWS Distributors managing billing transfers for hundreds of downstream customers face a painful operational problem. Every month, they have to manually set up cost reports, reconcile billing data across multiple accounts, and create custom charges to close gaps between what they pay AWS and what their customers see. Today I'll show you how we're automating this entire workflow."

---

## Act 1: The Dashboard (1 minute)

**Navigate to: Dashboard (`/`)**

"This is the distributor's home view. They see their total spend, billing groups, and cost trends at a glance."

**Point out:**
- Current month spend KPI
- Billing group cards showing active transfer relationships
- Monthly cost trend chart
- Service breakdown pie chart

"Each billing group represents a downstream customer whose bill this distributor manages. Let's look at the billing transfer details."

---

## Act 2: Billing Transfer Overview (1 minute)

**Navigate to: Billing Transfer (`/partner-dashboard`)**

"This page shows the margin analysis — for each customer, we compare what the distributor pays AWS (My View) versus what the customer sees (Showback). The difference is the distributor's margin."

**Point out:**
- Per-account P&L table: My View vs Showback vs Margin
- Margin badges (green = positive)
- Pro Forma Coverage section — shows which billing groups have support charges and credits modeled

"Notice the Pro Forma Coverage section. AWS Billing Conductor excludes support charges, credits, and refunds from the customer's Showback view by design. Distributors have to manually create Custom Line Items to model these. We'll come back to automating that."

---

## Act 3: CUR Export Manager — The Problem (2 minutes)

**Navigate to: CUR Export Manager (`/cur-manager`)**

"Here's where it gets painful. Every billing transfer relationship needs a Cost and Usage Report configured. Today, distributors do this manually in the AWS console — one at a time. They have to remember to create it AFTER the relationship activates, disable Split Cost Allocation, enter a 113-column SQL query, and configure the right billing view ARN. For 50 customers, that's 50 manual console sessions."

**Point out:**
- KPI cards: Total exports, Healthy, Unhealthy, Missing coverage
- The yellow warning: "1 billing group has no CUR export: bg-345993268006"
- The existing exports table with health status

"We can see bg-345993268006 has no CUR export. The old exports are UNHEALTHY — a known bug where settings revert after billing transfer activation."

**Click: "Create all missing exports"**

"One click. The system automatically creates the export with the correct column list, billing view ARN, Split Cost Allocation disabled, Parquet format, and a unique name. No console, no manual SQL."

**Wait for success message, then point out the new export in the table.**

---

## Act 4: Customer Reports — Per-Customer Downloads (2 minutes)

**Navigate to: Customer Reports (`/customer-reports`)**

"Now the CUR data lands in S3 as Parquet files. But a distributor with 1000 customers can't download a multi-gigabyte file and manually filter it in Excel. We use Amazon Athena to query the data at scale."

**Point out:**
- KPI cards: Billing periods, Customer accounts (23 accounts), Total line items (900K+)
- Search box and period filter
- Paginated table (20 per page)

"Each row shows a customer account, the billing period, and how many line items they have. The distributor can search by account ID or filter by period."

**Click: "Download for customer" on any row**

"This runs an Athena query that filters the CUR to just this customer's line items and downloads it as a CSV. The server never loads the raw data — Athena does the heavy lifting. This scales to thousands of customers."

---

## Act 5: Pro Forma Gap Analysis — Closing the Gaps (2 minutes)

**Navigate to: Pro Forma Gap Analysis (`/gap-analysis`)**

"This is the key automation. Remember how Billing Conductor excludes support charges and credits from the customer's Showback view? Distributors have to manually create Custom Line Items to model these — every month, for every customer."

**Point out:**
- KPI cards: Coverage progress bar, Groups with gaps, Total uncovered amount
- Billing groups table with Coverage column

**Click: "Demo mode" button (top right)**

"Let me turn on demo mode to simulate what this looks like with real support charges and credits."

**Point out the simulated gaps:**
- Each billing group now shows gaps: SUPPORT and CREDIT
- Dollar amounts for each gap
- "Fix selected" and "Fix all" buttons are now active

**Select a billing group checkbox, then click "Fix selected"**

"The review modal shows the exact Custom Line Items that will be created — name, type, amount. The distributor can adjust any value before confirming."

**Show the editable fields in the modal:**
- Name (editable)
- Description (editable)
- Type dropdown (Fee / Credit)
- Amount (editable)

"They review, adjust if needed, and click Create. The Custom Line Items are created in Billing Conductor automatically. No console, no manual calculation."

**Click Cancel (don't actually create in demo mode)**

---

## Act 6: Billing Assistant Chat (1 minute)

**Navigate to: Billing Assistant (`/chat`)**

"Finally, the distributor can ask natural language questions about their billing data."

**Type: "List my billing groups"**

"The agent calls the Billing Conductor API directly and presents the data in a clean table."

**Type: "How does billing transfer work?"**

"For knowledge questions, it draws from AWS documentation."

---

## Closing (30 seconds)

"To summarize what we built:

1. **CUR Export Manager** — One-click setup for all billing transfer CUR exports, with health monitoring
2. **Customer Reports** — Athena-powered per-customer CSV downloads that scale to 1000+ customers
3. **Pro Forma Gap Analysis** — Automated detection and one-click fix for support charges and credits missing from customer Showback views
4. **Billing Assistant** — Natural language queries against real billing data

All of this runs from the distributor's master billing account. The architecture uses CUR 2.0, Amazon Athena, and AWS Billing Conductor APIs — no manual console work required."

---

## Q&A Prep

**Q: How does this scale to 1000 customers?**
A: CUR exports have a 5-export limit, so we use a small number of exports covering all customers. Per-customer filtering happens at query time via Athena, which scales to terabytes.

**Q: What about the 5-export limit?**
A: The BCM Data Exports API limits to 5 COST_AND_USAGE_REPORT exports per account. We create 1-2 exports (Showback + My View) that cover all billing groups, then filter per-customer at download time.

**Q: Can customers see their own data?**
A: The distributor downloads a filtered CSV per customer. Future: direct customer portal access with row-level security.

**Q: What if the distributor doesn't want to pass through credits?**
A: The gap analysis shows the amounts but the distributor decides what to apply. They can edit or remove any suggested CLI before confirming. It's a business decision, not automatic.

**Q: What model does the chat use?**
A: Configurable via environment variable. Supports Claude (preferred for tool calling) and Amazon Nova Pro. Currently using Nova Pro due to a temporary channel account restriction on Anthropic models.
