# Processing Project (Tekis Process Flow) - Complete SQL Server Schema & Query Guide (40 Tables)

Database Engine: **Microsoft SQL Server (T-SQL)**
Project ID: `my_processing_project`

## Rules for Generating SQL Queries
- Generate **read-only `SELECT` queries only** (never `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `EXEC`).
- Use **SQL Server (T-SQL)** syntax:
  - Use `TOP (N)` (NEVER `LIMIT N`).
  - Use `ORDER BY ... OFFSET ... ROWS FETCH NEXT ... ROWS ONLY` for pagination.
  - Booleans (`bit`): `0` = active/false, `1` = inactive/true (e.g. `ISNULL(*_inactive, 0) = 0`).
  - Use `GETDATE()` / `DATEADD` / `DATEDIFF` for date math.
- **Never select sensitive columns:** `user_password`, `user_confirmpassword`, `user_rights`, `company_psswrd`, `company_cnfirmpsswrd`, `company_resetpwd`, `doc_basestr`, `ledger_gstin`, `ledger_pan`, `ledger_bankaccno`, `ledger_bankifsc`, `ledger_phone`, `ledger_mobile`, `ledger_emailid`.
- When querying `customcol_table` for a user, filter by `customcol_user_uid`.
- Note on `dctrn_table`: `dctrn_mas_uid` is `varchar(50)` while `dcmas_table.dcmas_uid` is `nvarchar(510)`; use `CAST(dcmas_uid AS varchar(50)) = dctrn_mas_uid` if needed.

## End-to-End Business Workflows & Common Join Patterns
- **Inward Data / Inventory Lots / Processing (`invmas_table` + `invtrn_table`):**
  `invmas_table` JOIN `invtrn_table` ON `invmas_uid = invtrn_mas_uid` JOIN `ledger_table` ON `invmas_ledger_uid = ledger_uid` JOIN `item_table` ON `invtrn_item_uid = item_uid` LEFT JOIN `process_table` ON `invmas_process = process_uid`
- **Delivery Challan / Dispatch (`dcmas_table` + `dctrn_table`):**
  `dcmas_table` JOIN `dctrn_table` ON `dcmas_uid = dctrn_mas_uid` JOIN `ledger_table` ON `dcmas_ledger_uid = ledger_uid` JOIN `item_table` ON `dctrn_item_uid = item_uid` LEFT JOIN `counter_table` ON `dcmas_counter_uid = counter_uid`
- **Sales / Billing (`salemas_table` + `saletrn_table`):**
  `salemas_table` JOIN `saletrn_table` ON `salemas_uid = saletrn_mas_uid` JOIN `ledger_table` ON `salemas_ledger_uid = ledger_uid` JOIN `item_table` ON `saletrn_item_uid = item_uid` LEFT JOIN `unit_table` ON `item_unit_uid = unit_uid` LEFT JOIN `tax_table` ON `item_tax_uid = tax_uid`
- **Finishing (`fin_table`):**
  `fin_table` JOIN `item_table` ON `fin_item_uid = item_uid` JOIN `ledger_table` ON `fin_ledger_uid = ledger_uid` LEFT JOIN `invtrn_table` ON `fin_lotNo = invtrn_lotno AND fin_item_uid = invtrn_item_uid` (for width/finwidth)
- **Stock Checking / Packing (`chk_table`):**
  `chk_table` JOIN `ledger_table` ON `chk_ledger_uid = ledger_uid` JOIN `item_table` ON `chk_item_uid = item_uid` LEFT JOIN `invtrn_table` ON `chk_lotno = invtrn_lotno AND chk_item_uid = invtrn_item_uid` (for width/finwidth)
- **Active Ledgers (Customers / Suppliers / Parties) & Geography:**
  `ledger_table` JOIN `ledgroup_table` ON `ledger_ledgroup_uid = ledgroup_uid` LEFT JOIN `area_table` ON `ledger_area = area_uid` LEFT JOIN `district_table` ON `ledger_district_uid = district_uid` LEFT JOIN `state_table` ON `ledger_state_uid = state_uid` LEFT JOIN `country_table` ON `ledger_country_uid = country_uid`
- **Items, Groups, Units & Pricing:**
  `item_table` LEFT JOIN `itemgroup_table` ON `item_group_uid = itemgroup_uid` LEFT JOIN `unit_table` ON `item_unit_uid = unit_uid` LEFT JOIN `tax_table` ON `item_tax_uid = tax_uid` LEFT JOIN `mrp_table` ON `item_uid = mrp_product_uid`
- **Accounting Vouchers (`vch_table`):**
  `vch_table` JOIN `ledger_table` ON `vch_ledger_uid = ledger_uid` LEFT JOIN `entrynum_table` ON `vch_entrynum_uid = entrynum_uid` LEFT JOIN `counter_table` ON `vch_counter_uid = counter_uid`
- **Attendance & Staff Salary (`attendance_table` / `staffsalary_table`):**
  `attendance_table` JOIN `ledger_table` ON `attendance_ledger_uid = ledger_uid` JOIN `salarytype_table` ON `attendance_salarytype_uid = salarytype_uid`
- **Numbering & Counters:**
  `entrynum_table` JOIN `counter_table` ON `entrynum_uid = counter_entrynum_uid` (plus `billdaily_table`, `billmonthly_table`, `billyearly_table` via `*_entrynum_uid`)
- **Documents (Metadata Only, Exclude `doc_basestr`):**
  `doc_table` WHERE `doc_entry = @entry AND doc_entry_uid = @entry_uid`

---

## Tables by Module (40 Tables)

### Inventory, Inward, Finishing & Dispatch
- **`invmas_table`** (Inventory / Inward Headers): `invmas_aid`, `invmas_uid`, `invmas_date`, `invmas_ledger_uid` (-> `ledger_table.ledger_uid`), `invmas_dcNo`, `invmas_dcdate`, `invmas_process` (-> `process_table.process_uid`), `invmas_remarks`
- **`invtrn_table`** (Inventory / Inward Lines): `invtrn_aid`, `invtrn_uid`, `invtrn_mas_uid` (-> `invmas_table.invmas_uid`), `invtrn_order`, `invtrn_lotno`, `invtrn_item_uid` (-> `item_table.item_uid`), `invtrn_width`, `invtrn_finwidth`, `invtrn_pcs`, `invtrn_kgs`, `invtrn_mtrs`
- **`dcmas_table`** (Delivery Challan / Dispatch Headers): `dcmas_aid`, `dcmas_uid`, `dcmas_ledger_uid` (-> `ledger_table.ledger_uid`), `dcmas_date`, `dcmas_dctype`, `dcmas_Counter`, `dcmas_type`, `dcmas_counter_uid` (-> `counter_table.counter_uid`), `dcmas_vehicleno`
- **`dctrn_table`** (Delivery Challan / Dispatch Lines): `dctrn_aid`, `dctrn_uid`, `dctrn_mas_uid` (-> `dcmas_table.dcmas_uid`), `dctrn_lotno`, `dctrn_item_uid` (-> `item_table.item_uid`), `dctrn_unit`, `dctrn_pcs`, `dctrn_kgs`, `dctrn_mtrs`, `dctrn_rate`, `dctrn_taxrate`, `dctrn_amount`, `dctrn_netamt`
- **`fin_table`** (Finished-Item / Finishing): `fin_aid`, `fin_uid`, `fin_item_uid` (-> `item_table.item_uid`), `fin_ledger_uid` (-> `ledger_table.ledger_uid`), `fin_date`, `fin_lotNo`, `fin_pcs`, `fin_kgs`, `fin_mtrs`, `fin_mtrs_details`, `fin_lotcomp`, `fin_mtrs_list` *(Note: no `fin_width`, `fin_finwidth`, or `fin_remarks` columns; join `invtrn_table` on `fin_lotNo = invtrn_lotno` for width)*
- **`chk_table`** (Stock Check / Packing): `chk_aid`, `chk_uid`, `chk_ledger_uid` (-> `ledger_table.ledger_uid`), `chk_item_uid` (-> `item_table.item_uid`), `chk_date`, `chk_pcs`, `chk_kgs`, `chk_mtrs`, `chk_lotno` *(Note: no `chk_width`, `chk_finwidth`, or `chk_remarks` columns; join `invtrn_table` on `chk_lotno = invtrn_lotno` for width)*
- **`process_table`** (Manufacturing / Operational Processes): `process_aid`, `process_uid`, `process_inactive`, `process_name`, `process_mtname`

### Sales & Pricing
- **`salemas_table`** (Sales Invoice Headers): `salemas_aid`, `salemas_uid`, `salemas_ledger_uid` (-> `ledger_table.ledger_uid`), `salesmas_state_uid` (-> `state_table.state_uid`), `salemas_date`, `salemas_dctype`, `salemas_gst_uid`, `salemas_counter_uid` (-> `counter_table.counter_uid`), `salemas_Counter`, `salemas_type`
- **`saletrn_table`** (Sales Invoice Lines): `saletrn_aid`, `saletrn_uid`, `saletrn_mas_uid` (-> `salemas_table.salemas_uid`), `saletrn_item_uid` (-> `item_table.item_uid`), `saletrn_lotno`, `saletrn_unit`, `saletrn_pcs`, `saletrn_kgs`, `saletrn_mtrs`, `saletrn_rate`, `saletrn_amount`, `saletrn_disper`, `saletrn_disamt`, `saletrn_taxrate`, `saletrn_taxamt`, `saletrn_netamt`
- **`mrp_table`** (Company/Product Pricing & Cost): `mrp_aid`, `mrp_company_uid` (-> `company_table.company_uid`), `mrp_uid`, `mrp_inactive`, `mrp_product_uid` (-> `item_table.item_uid`), `mrp_date`, `mrp_mrprate`, `mrp_qty`, `mrp_prate`, `mrp_cost`, `mrp_srate`, `mrp_sprate1`
- **`margin_table`** (Margin & Price-Adjustment Rules): `margin_aid`, `margin_uid`, `margin_inactive`, `margin_name`, `margin_calfor`, `margin_rate`, `margin_per`, `margin_amt`, `margin_roundedto`, `margin_roundedtype`
- **`privilege_table`** (Customer Loyalty & Discounts): `privilege_aid`, `privilege_uid`, `privilege_name`, `privilege_mobile`, `privilege_dob`, `privilege_weddate`, `privilege_disper`, `privilege_pricelist`, `privilege_ptno`, `privilege_ptamt`, `privilege_ledger_uid` (-> `ledger_table.ledger_uid`), `privilege_inactive`

### Inventory Master & Units
- **`item_table`**: `item_aid`, `item_uid`, `item_inactive`, `item_name`, `item_mtname`, `item_printname`, `item_unit_uid` (-> `unit_table.unit_uid`), `item_group_uid` (-> `itemgroup_table.itemgroup_uid`), `item_tax_uid` (-> `tax_table.tax_uid`), `item_ratecal`
- **`itemgroup_table`**: `itemgroup_aid`, `itemgroup_uid`, `itemgroup_inactive`, `itemgroup_name`, `itemgroup_mtname`
- **`unit_table`**: `unit_aid`, `unit_uid`, `unit_inactive`, `unit_name`, `unit_decimal`, `unit_uqc` (-> `uqc_table.uqc_uid`)
- **`unitconv_table`**: `unitconv_aid`, `unitconv_company_uid` (-> `company_table.company_uid`), `unitconv_uid`, `unitconv_inactive`, `unitconv_baseunit_uid` (-> `unit_table.unit_uid`), `unitconv_convunit_uid` (-> `unit_table.unit_uid`), `unitconv_detail`
- **`uqc_table`**: `uqc_aid`, `uqc_uid`, `uqc_inactive`, `uqc_name`, `uqc_mtname`, `uqc_desc`
- **`tax_table`**: `tax_aid`, `tax_uid`, `tax_inactive`, `tax_name`, `tax_taxtype`, `tax_rounded`, `tax_taxper`, `tax_vatsalper`, `tax_vatpurper`, `tax_sgstper`, `tax_cgstper`, `tax_igstper`, `tax_cessper`

### Accounting, Ledgers & Vouchers
- **`ledger_table`**: `ledger_aid`, `ledger_uid`, `ledger_inactive`, `ledger_code`, `ledger_name`, `ledger_ledgroup_uid` (-> `ledgroup_table.ledgroup_uid`), `ledger_gno`, `ledger_opening`, `ledger_opentype`, `ledger_taxtype`, `ledger_gsttype`, `ledger_taxper`, `ledger_usegst`, `ledger_hsnsac`, `ledger_area`, `ledger_district_uid`, `ledger_state_uid`, `ledger_country_uid` (Restricted: `ledger_bankaccno`, `ledger_bankifsc`, `ledger_gstin`, `ledger_pan`, `ledger_mobile`, `ledger_opening`)
- **`ledgroup_table`**: `ledgroup_aid`, `ledgroup_uid`, `ledgroup_inactive`, `ledgroup_name`, `ledgroup_under` (-> `ledgroup_table.ledgroup_uid`), `ledgroup_gno`, `ledgroup_stdgroup`
- **`leddet_table`**: `leddet_aid`, `leddet_ledger_uid` (-> `ledger_table.ledger_uid`), `leddet_entry`, `leddet_whatsapp`, `leddet_mail`
- **`vch_table`**: `vch_aid`, `vch_uid`, `vch_entrynum_uid` (-> `entrynum_table.entrynum_uid`), `vch_type`, `vch_date`, `vch_ledger_uid` (-> `ledger_table.ledger_uid`), `vch_cr`, `vch_dr`, `vch_refbuid`, `vch_refbtype`, `vch_narration`, `vch_cancel`, `vch_counter_uid` (-> `counter_table.counter_uid`)
- **`clgstk_table`** (Closing Ledger Stock Snapshot): `ledger_uid` (-> `ledger_table.ledger_uid`), `stk_month`, `stk_year`, `stk_value`, `stk_date`

### Billing Sequences, Counters & Configuration
- **`entrynum_table`**: `entrynum_aid`, `entrynum_uid`, `entrynum_name`, `entrynum_entrytype`, `entrynum_method`, `entrynum_restarton`, `entrynum_printmethod`, `entrynum_enumno`, `entrynum_vchtype`, `entrynum_cash`, `entrynum_credit`, `entrynum_card`, `entrynum_sendwhatsapp`, `entrynum_sendmail`
- **`counter_table`**: `counter_aid`, `counter_uid`, `counter_inactive`, `counter_name`, `counter_entrynum_uid` (-> `entrynum_table.entrynum_uid`), `counter_roundedto`, `counter_roundedtype`, `counter_cashledger_uid` (-> `ledger_table.ledger_uid`), `counter_roundedledger_uid` (-> `ledger_table.ledger_uid`), `counter_singlevchentry`, `counter_nongst`
- **`billdaily_table`**: `billdaily_aid`, `billdaily_uid`, `billdaily_entrynum_uid` (-> `entrynum_table.entrynum_uid`), `billdaily_date`, `billdaily_year`, `billdaily_cashstartno`, `billdaily_creditstartno`, `billdaily_cardstartno`
- **`billmonthly_table`**: `billmonthly_aid`, `billmonthly_uid`, `billmonthly_entrynum_uid` (-> `entrynum_table.entrynum_uid`), `billmonthly_month`, `billmonthly_year`
- **`billyearly_table`**: `billyearly_aid`, `billyearly_uid`, `billyearly_entrynum_uid` (-> `entrynum_table.entrynum_uid`), `billyearly_date`, `billyearly_todate`, `billyearly_year`
- **`addon_table`**: `addon_aid`, `addon_uid`, `addon_inactive`, `addon_name`, `addon_mtname`, `addon_type`, `addon_datatype`, `addon_length`, `addon_decimal`, `addon_selection`, `addon_trnentrynum`, `addon_masentrynum`
- **`customcol_table`** (User-Scoped): `customcol_aid`, `customcol_uid`, `customcol_entry`, `customcol_mtentry`, `customcol_type`, `customcol_details`, `customcol_user_uid` (-> `user_table.user_uid`)

### Geography, Company, HR, Security & Documents
- **`country_table`**: `country_aid`, `country_uid`, `country_inactive`, `country_name`, `country_mtname`
- **`state_table`**: `state_aid`, `state_uid`, `state_inactive`, `state_code`, `state_name`, `state_country_uid` (-> `country_table.country_uid`)
- **`district_table`**: `district_aid`, `district_uid`, `district_inactive`, `district_name`, `district_mtname`, `district_state_uid` (-> `state_table.state_uid`)
- **`area_table`**: `area_aid`, `area_uid`, `area_inactive`, `area_name`, `area_mtname`, `area_under` (-> `area_table.area_uid`), `area_stdgroup`
- **`company_table`**: `company_aid`, `company_uid`, `company_name`, `company_yearfrom`, `company_yearto`, `company_curfrom`, `company_curto`, `company_backup` (Restricted: `company_psswrd`, `company_cnfirmpsswrd`, `company_resetpwd`, `company_gstin`, `company_pan`, `company_mobile`, `company_email`, `company_logo1`, `company_logo2`)
- **`salarytype_table`**: `salarytype_aid`, `salarytype_uid`, `salarytype_inactive`, `salarytype_name`, `salarytype_method`
- **`attendance_table`**: `attendance_aid`, `attendance_uid`, `attendance_ledger_uid` (-> `ledger_table.ledger_uid`), `attendance_salarytype_uid` (-> `salarytype_table.salarytype_uid`), `attendance_type`, `attendance_amount`, `attendance_date`
- **`staffsalary_table`**: `staffsalary_aid`, `staffsalary_uid`, `staffsalary_ledger_uid` (-> `ledger_table.ledger_uid`), `staffsalary_salarytype_uid` (-> `salarytype_table.salarytype_uid`), `staffsalary_amount`
- **`user_table`** (Admin-Only): `user_aid`, `user_uid`, `user_inactive`, `user_name`, `user_standard`, `user_type`, `user_showallarea` (Never expose `user_password`, `user_confirmpassword`, `user_rights`)
- **`doc_table`**: `doc_aid`, `doc_uid`, `doc_entry`, `doc_entry_uid`, `doc_name`, `doc_type`, `doc_size` (Never expose `doc_basestr`)
