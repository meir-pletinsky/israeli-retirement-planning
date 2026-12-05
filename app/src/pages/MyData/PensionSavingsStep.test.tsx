import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { clearAllData, loadProfileFromDb, saveProfileToDb } from "../../storage/db";
import { buildTestProfile } from "../../test/domainFixtures";
import { renderWithProviders } from "../../test/renderWithProviders";
import { PensionSavingsStep } from "./PensionSavingsStep";

beforeEach(async () => {
  await clearAllData();
});

describe("PensionSavingsStep — accounts repeater", () => {
  it("supports adding, editing, and removing a pension account", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PensionSavingsStep />, {
      route: "/my-data/pension-savings",
    });

    // Initially empty.
    expect(
      await screen.findByText(/no accounts added yet/i),
    ).toBeInTheDocument();

    // Add an account.
    await user.click(screen.getByRole("button", { name: "Add account" }));
    await user.type(screen.getByLabelText(/^Provider name/), "Menora Mivtachim");
    // NumberField's label wraps a currency-suffix span alongside the input,
    // so its computed label text is "Total accumulated balance₪" — match by
    // substring rather than exact string.
    await user.type(
      screen.getByLabelText(/Total accumulated balance/),
      "150000",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    // The name and balance show in the table row.
    expect(await screen.findByText("Menora Mivtachim")).toBeInTheDocument();
    const row = () => screen.getByRole("row", { name: /Menora Mivtachim/ });
    expect(row()).toHaveTextContent("\u20aa150,000");
    expect(screen.queryByText(/no accounts added yet/i)).not.toBeInTheDocument();

    // Edit it.
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const balanceInput = screen.getByLabelText(/Total accumulated balance/);
    await user.clear(balanceInput);
    await user.type(balanceInput, "175000");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(row()).toHaveTextContent("\u20aa175,000"));

    // Remove it (through the confirm modal).
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(screen.queryByText("Menora Mivtachim")).not.toBeInTheDocument(),
    );
    expect(screen.getByText(/no accounts added yet/i)).toBeInTheDocument();
  });

  it("saves contribution rates entered in the Ongoing contributions section", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PensionSavingsStep />, {
      route: "/my-data/pension-savings",
    });

    await user.click(await screen.findByRole("button", { name: "Add account" }));
    await user.type(screen.getByLabelText(/^Provider name/), "Clal");
    await user.click(screen.getByRole("button", { name: /ongoing contributions/i }));
    await user.type(screen.getByLabelText(/Monthly gross salary these rates apply to/), "27000");
    await user.type(screen.getByLabelText(/Employee contribution rate/), "6");
    await user.type(screen.getByLabelText(/Employer contribution rate/), "6.5");
    await user.type(screen.getByLabelText(/Severance contribution rate/), "6");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findAllByText("Clal")).not.toHaveLength(0);
    await waitFor(async () => {
      const stored = await loadProfileFromDb();
      expect(stored?.pensionSavings.accounts[0].contributions).toEqual({
        monthlySalaryBase: 27000,
        employeeRatePercent: 6,
        employerRatePercent: 6.5,
        severanceRatePercent: 6,
      });
    });
  });
  it("saves the spouse's survivors' pension entered in the Insurance coverages section", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PensionSavingsStep />, {
      route: "/my-data/pension-savings",
    });

    await user.click(await screen.findByRole("button", { name: "Add account" }));
    await user.type(screen.getByLabelText(/^Provider name/), "Clal");
    await user.click(screen.getByRole("button", { name: /insurance coverages/i }));
    await user.type(screen.getByLabelText(/Monthly survivors' pension to a spouse/), "4080");
    await user.type(screen.getByLabelText(/Spouse's survivors' pension, % of pensionable salary/), "51");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findAllByText("Clal")).not.toHaveLength(0);
    await waitFor(async () => {
      const stored = await loadProfileFromDb();
      expect(stored?.pensionSavings.accounts[0].insuranceCoverages).toMatchObject({
        monthlySurvivorsSpousePension: 4080,
        survivorSpousePercent: 51,
      });
    });
  });

  it("links to the Pension Clearing House import", async () => {
    renderWithProviders(<PensionSavingsStep />, {
      route: "/my-data/pension-savings",
    });

    expect(await screen.findByRole("link", { name: "Import Clearing House report" })).toHaveAttribute(
      "href",
      "/import/clearing-house",
    );
    expect(screen.getByText("Have a Pension Clearing House report?")).toBeInTheDocument();
  });

  it("saves the policy number and fund ID and shows them in the account's table row", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PensionSavingsStep />, {
      route: "/my-data/pension-savings",
    });

    await user.click(await screen.findByRole("button", { name: "Add account" }));
    await user.type(screen.getByLabelText(/^Provider name/), "Clal");
    await user.type(screen.getByLabelText(/^Policy \/ account number/), "CLAL-9255621");
    await user.type(screen.getByLabelText(/^Fund \/ program ID/), "12345");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Policy CLAL-9255621 · Fund 12345")).toBeInTheDocument();
    await waitFor(async () => {
      const [account] = (await loadProfileFromDb())!.pensionSavings.accounts;
      expect(account).toMatchObject({ policyNumber: "CLAL-9255621", fundId: "12345" });
    });
  });

  it("tags what the calculation uses and what is for reference only", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PensionSavingsStep />, {
      route: "/my-data/pension-savings",
    });

    await user.click(await screen.findByRole("button", { name: "Add account" }));

    const labelOf = (name: RegExp) => {
      const field = screen.getByLabelText(name);
      // A date field's label sits beside its input (the calendar button shares the input's box).
      return field.closest("label") ?? document.querySelector(`label[for="${field.id}"]`);
    };
    expect(labelOf(/^Product category/)).toHaveTextContent("Recommended");
    expect(labelOf(/^Account status/)).toHaveTextContent("Recommended");
    expect(labelOf(/^Total accumulated balance/)).toHaveTextContent("Recommended");
    expect(labelOf(/^Policy \/ account number/)).toHaveTextContent("Reference only");
    expect(labelOf(/^Fund \/ program ID/)).toHaveTextContent("Reference only");
    expect(labelOf(/^Provider name/)).toHaveTextContent("Reference only");
    // The dates only matter for a study fund.
    expect(labelOf(/^Join date/)).toHaveTextContent("Reference only");
    await user.selectOptions(screen.getByLabelText(/^Product category/), "studyFund");
    expect(labelOf(/^Join date/)).toHaveTextContent("Recommended");
    expect(labelOf(/^Liquidity date/)).toHaveTextContent("Recommended");
  });

  it("tags only the individual fields that do not feed the calculation inside mixed sections", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });
    await user.click(await screen.findByRole("button", { name: "Add account" }));

    const balanceSection = screen.getByRole("button", { name: /^Balance breakdown/ });
    expect(balanceSection).not.toHaveTextContent("Reference only");
    const insuranceSection = screen.getByRole("button", { name: /^Insurance coverages/ });
    const feesSection = screen.getByRole("button", { name: /^Investment track & fees/ });
    expect(insuranceSection).not.toHaveTextContent("Reference only");
    expect(feesSection).not.toHaveTextContent("Reference only");

    await user.click(balanceSection);
    await user.click(insuranceSection);
    await user.click(feesSection);
    const labelOf = (name: RegExp) => screen.getByLabelText(name).closest("label");
    expect(labelOf(/^Pre-2008 capital balance/)).not.toHaveTextContent("Reference only");
    expect(labelOf(/^Post-2008 annuity balance/)).not.toHaveTextContent("Reference only");
    expect(labelOf(/^Tikun 190 capital balance/)).not.toHaveTextContent("Reference only");
    expect(labelOf(/^Severance balance/)).toHaveTextContent("Reference only");
    expect(labelOf(/^Death coverage amount/)).not.toHaveTextContent("Reference only");
    expect(labelOf(/^Monthly risk premium deduction/)).not.toHaveTextContent("Reference only");
    expect(labelOf(/^Monthly survivors' pension to a spouse/)).not.toHaveTextContent("Reference only");
    expect(labelOf(/^Fee from accumulation/)).not.toHaveTextContent("Reference only");
    expect(labelOf(/^Monthly disability amount/)).toHaveTextContent("Reference only");
    expect(labelOf(/^Investment track name/)).toHaveTextContent("Reference only");
    expect(labelOf(/^Fee from deposit/)).toHaveTextContent("Reference only");
  });

  describe("payout choices (flexible accounts) and financial savings policy", () => {
    const PAYOUT_SELECT = /^How you plan to take this money/;
    const NUDGE = /Nothing changes yet: enter a conversion factor/;

    it("offers payout choices for flexible accounts only, and hides pension-only sections for financial savings policies", async () => {
      const user = userEvent.setup();
      renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });
      await user.click(await screen.findByRole("button", { name: "Add account" }));

      expect(screen.queryByLabelText(PAYOUT_SELECT)).not.toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText(/^Product category/), "comprehensivePension");
      expect(screen.queryByLabelText(PAYOUT_SELECT)).not.toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText(/^Product category/), "financialSavingsPolicy");
      expect(screen.queryByLabelText(PAYOUT_SELECT)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Annuity parameters/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Balance breakdown/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Insurance coverages/ })).not.toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText(/^Product category/), "investmentProvidentFund");
      expect(screen.getByLabelText(PAYOUT_SELECT)).toHaveValue("default");
    });

    it("asks for a conversion factor or estimate once annuity is chosen, and syncs lifeAnnuityFrom60", async () => {
      const user = userEvent.setup();
      renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });
      await user.click(await screen.findByRole("button", { name: "Add account" }));
      await user.type(screen.getByLabelText(/^Provider name/), "Meitav");
      await user.selectOptions(screen.getByLabelText(/^Product category/), "investmentProvidentFund");

      expect(screen.queryByText(NUDGE)).not.toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText(PAYOUT_SELECT), "annuity");
      expect(screen.getByRole("status")).toHaveTextContent(NUDGE);

      await user.click(screen.getByRole("button", { name: /^Annuity parameters/ }));
      await user.type(screen.getByLabelText(/^Conversion factor/), "200");
      expect(screen.queryByText(NUDGE)).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(async () => {
        const [account] = (await loadProfileFromDb())!.pensionSavings.accounts;
        expect(account).toMatchObject({
          productCategory: "investmentProvidentFund",
          lifeAnnuityFrom60: true,
          payoutPlan: { mode: "annuity", annuityPercent: null },
        });
      });
    });

    it("persists a partial annuity split and shows its payout badge in the summary table", async () => {
      const user = userEvent.setup();
      renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });
      await user.click(await screen.findByRole("button", { name: "Add account" }));
      await user.type(screen.getByLabelText(/^Provider name/), "Altshuler");
      await user.selectOptions(screen.getByLabelText(/^Product category/), "investmentProvidentFund");
      await user.type(screen.getByLabelText(/Total accumulated balance/), "400000");

      await user.selectOptions(screen.getByLabelText(PAYOUT_SELECT), "partial");
      const pctInput = screen.getByLabelText(/^Share taken as a life annuity/);
      await user.clear(pctInput);
      await user.type(pctInput, "60");

      await user.click(screen.getByRole("button", { name: /^Annuity parameters/ }));
      await user.type(screen.getByLabelText(/^Conversion factor/), "200");
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(async () => {
        const [account] = (await loadProfileFromDb())!.pensionSavings.accounts;
        expect(account).toMatchObject({
          lifeAnnuityFrom60: false,
          payoutPlan: { mode: "partial", annuityPercent: 60 },
        });
      });
      expect(await screen.findByText(/\u2066?60%\u2069? annuity/)).toBeInTheDocument();
    });
  });

  describe("inheritable by heirs (What-If estimate)", () => {
    it("defaults to automatic and persists partial and none overrides", async () => {
      const user = userEvent.setup();
      renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

      await user.click(await screen.findByRole("button", { name: "Add account" }));
      await user.type(screen.getByLabelText(/^Provider name/), "Altshuler");
      await user.selectOptions(screen.getByLabelText(/^Product category/), "studyFund");
      await user.type(screen.getByLabelText(/Total accumulated balance/), "200000");

      const modeSelect = screen.getByLabelText(/^Inheritable by heirs/);
      expect(modeSelect).toHaveValue("auto");
      expect(screen.getByText(/Automatic: counts the full remaining balance/)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Inheritable amount today/)).not.toBeInTheDocument();

      // Switch to partial and enter an amount; implied percentage appears.
      await user.selectOptions(modeSelect, "partial");
      const amountInput = screen.getByLabelText(/Inheritable amount today/);
      await user.type(amountInput, "80000");
      expect(screen.getByText(/About \u2066?40%\u2069? of today's balance/)).toBeInTheDocument();

      // Exceeding total balance shows the capped notice.
      await user.clear(amountInput);
      await user.type(amountInput, "250000");
      expect(screen.getByText(/capped at 100%/)).toBeInTheDocument();

      await user.clear(amountInput);
      await user.type(amountInput, "80000");
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(async () => {
        const [account] = (await loadProfileFromDb())!.pensionSavings.accounts;
        expect(account.inheritable).toEqual({ mode: "partial", amount: 80000 });
      });

      // Edit to "none" clears the partial amount.
      await user.click(screen.getByRole("button", { name: "Edit" }));
      await user.selectOptions(screen.getByLabelText(/^Inheritable by heirs/), "none");
      expect(screen.queryByLabelText(/Inheritable amount today/)).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(async () => {
        const [account] = (await loadProfileFromDb())!.pensionSavings.accounts;
        expect(account.inheritable).toEqual({ mode: "none", amount: null });
      });
    });
  });

  describe("where an account came from", () => {
    const REPORT = {
      id: "r1",
      owner: "self" as const,
      personKeys: ["k"],
      firstName: "Dana",
      ageAtImport: 46,
      reportDate: "2026-05-01",
      importedAt: "2026-05-02",
      sample: false,
    };

    async function seedAccounts(reportId: string | null, reports = [REPORT]) {
      const base = buildTestProfile({ age: 46, pensionBalances: [1000] });
      const [account] = base.pensionSavings.accounts;
      await saveProfileToDb({
        ...base,
        pensionSavings: { ...base.pensionSavings, accounts: [{ ...account, reportId }], reports },
      });
    }

    it("says a hand-typed account was added manually", async () => {
      await seedAccounts(null, []);
      renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });
      expect(await screen.findByText("Added manually")).toBeInTheDocument();
      expect(screen.queryByRole("columnheader", { name: "Source" })).not.toBeInTheDocument();
      expect(screen.getByText("Added manually")).toHaveClass("chip");
    });

    it("names the report's person and date for an imported account", async () => {
      await seedAccounts("r1");
      renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });
      expect(await screen.findByText("Report of Dana, age 46 \u00b7 01/05/2026")).toBeInTheDocument();
    });

    it("removes the report record with the last account that came from it", async () => {
      await seedAccounts("r1");
      const user = userEvent.setup();
      renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });
      await screen.findByText("Report of Dana, age 46 \u00b7 01/05/2026");

      await user.click(screen.getByRole("button", { name: "Remove" }));
      await user.click(screen.getByRole("button", { name: "Confirm" }));
      await waitFor(async () => {
        const saved = (await loadProfileFromDb())!.pensionSavings;
        expect(saved.accounts).toHaveLength(0);
        expect(saved.reports).toHaveLength(0);
      });
    });
  });
});

describe("PensionSavingsStep — tax rules by age", () => {
  const TITLE = "How each account is taxed at different ages";

  it("lists the tax rules of each account, collapsed until opened", async () => {
    const user = userEvent.setup();
    await saveProfileToDb(
      buildTestProfile({
        age: 50,
        pensionBalances: [100_000],
        pensionAccountOverrides: [{ productCategory: "investmentProvidentFund", providerName: "My Fund" }],
      }),
    );
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    const card = await screen.findByRole("region", { name: TITLE });
    const account = within(card).getByRole("group", { name: "My Fund" });
    expect(account).not.toHaveAttribute("open");
    await user.click(within(account).getByRole("heading", { name: "My Fund" }));
    expect(account).toHaveAttribute("open");
    expect(within(account).getByText("Whole balance")).toBeInTheDocument();
  });

  it("shows only the accounts of the person whose tab is open", async () => {
    const user = userEvent.setup();
    await saveProfileToDb(
      buildTestProfile({
        age: 50,
        maritalStatus: "married",
        spouse: { age: 48 },
        pensionBalances: [100_000, 40_000],
        pensionAccountOverrides: [
          { owner: "self", providerName: "My Fund", productCategory: "studyFund" },
          { owner: "spouse", providerName: "Partner Fund", productCategory: "studyFund" },
        ],
      }),
    );
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    const card = await screen.findByRole("region", { name: TITLE });
    expect(within(card).getByRole("group", { name: "My Fund" })).toBeInTheDocument();
    expect(within(card).queryByRole("group", { name: "Partner Fund" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^Partner/ }));
    const partnerCard = await screen.findByRole("region", { name: TITLE });
    expect(within(partnerCard).getByRole("group", { name: "Partner Fund" })).toBeInTheDocument();
    expect(within(partnerCard).queryByRole("group", { name: "My Fund" })).not.toBeInTheDocument();
  });

  it("is not shown when there are no accounts", async () => {
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    await screen.findByRole("button", { name: "Add account" });
    expect(screen.queryByRole("region", { name: TITLE })).not.toBeInTheDocument();
  });
});

describe("PensionSavingsStep — account owner", () => {
  const married = { maritalStatus: "married" as const, spouse: { age: 48 } };

  async function seed(profile: ReturnType<typeof buildTestProfile>) {
    await saveProfileToDb(profile);
  }

  it("does not show person tabs or ask who owns an account for a single person", async () => {
    const user = userEvent.setup();
    await seed(buildTestProfile({ age: 50, pensionBalances: [100_000] }));
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    await screen.findAllByText("Test Provider");
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByLabelText("Account owner")).not.toBeInTheDocument();
  });

  it("shows each person's accounts on their own tab", async () => {
    const user = userEvent.setup();
    await seed(
      buildTestProfile({
        age: 50,
        ...married,
        pensionBalances: [100_000, 40_000],
        pensionAccountOverrides: [
          { owner: "self", providerName: "My Fund" },
          { owner: "spouse", providerName: "Partner Fund" },
        ],
      }),
    );
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    const meTab = await screen.findByRole("tab", { name: /^Me/ });
    const partnerTab = screen.getByRole("tab", { name: /^Partner/ });
    expect(meTab).toHaveAttribute("aria-selected", "true");
    expect(meTab).toHaveTextContent("\u20aa100,000");
    expect(partnerTab).toHaveTextContent("\u20aa40,000");
    expect(screen.getAllByText("My Fund")).not.toHaveLength(0);
    expect(screen.queryByText("Partner Fund")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "My accounts" })).toBeInTheDocument();

    await user.click(partnerTab);
    expect(partnerTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByText("Partner Fund")).not.toHaveLength(0);
    expect(screen.queryByText("My Fund")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Partner's accounts" })).toBeInTheDocument();
  });

  it("opens on the partner's tab when asked to by the page address", async () => {
    await seed(
      buildTestProfile({
        age: 50,
        ...married,
        pensionBalances: [100_000],
        pensionAccountOverrides: [{ owner: "spouse" }],
      }),
    );
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings?person=spouse" });

    expect(await screen.findByRole("tab", { name: /^Partner/ })).toHaveAttribute("aria-selected", "true");
  });

  it("lets a married user assign an account to their partner and follows it to their tab", async () => {
    const user = userEvent.setup();
    await seed(buildTestProfile({ age: 50, ...married, pensionBalances: [100_000] }));
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    await user.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByRole("heading", { name: "Pension / savings account \u2014 Me" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Account owner"), "spouse");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("tab", { name: /^Partner/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(async () => {
      const stored = await loadProfileFromDb();
      expect(stored?.pensionSavings.accounts[0].owner).toBe("spouse");
    });
  });

  it("presets a new account's owner to the person whose tab is open", async () => {
    const user = userEvent.setup();
    await seed(buildTestProfile({ age: 50, ...married }));
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    await user.click(await screen.findByRole("button", { name: "Add account" }));
    expect(screen.getByLabelText("Account owner")).toHaveValue("self");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("tab", { name: /^Partner/ }));
    await user.click(screen.getByRole("button", { name: "Add account" }));
    expect(screen.getByLabelText("Account owner")).toHaveValue("spouse");
  });

  it("points the import at the person whose tab is open", async () => {
    const user = userEvent.setup();
    await seed(buildTestProfile({ age: 50, ...married }));
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    expect(await screen.findByRole("link", { name: "Import my Clearing House report" })).toHaveAttribute(
      "href",
      "/import/clearing-house?owner=self",
    );
    await user.click(screen.getByRole("tab", { name: /^Partner/ }));
    expect(screen.getByRole("link", { name: "Import my partner's Clearing House report" })).toHaveAttribute(
      "href",
      "/import/clearing-house?owner=spouse",
    );
  });

  it("warns that the partner's accounts are not counted until the partner's age is entered", async () => {
    const user = userEvent.setup();
    await seed(
      buildTestProfile({
        age: 50,
        maritalStatus: "married",
        pensionBalances: [100_000],
        pensionAccountOverrides: [{ owner: "spouse" }],
      }),
    );
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    await user.click(await screen.findByRole("tab", { name: /^Partner/ }));
    expect(await screen.findByRole("note")).toHaveTextContent("Enter your partner's age on the Personal tab");
  });

  it("keeps the partner's tab, with a married-couples note, once the user is no longer married", async () => {
    const user = userEvent.setup();
    await seed(
      buildTestProfile({
        age: 50,
        maritalStatus: "divorced",
        pensionBalances: [100_000],
        pensionAccountOverrides: [{ owner: "spouse" }],
      }),
    );
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    await user.click(await screen.findByRole("tab", { name: /^Partner/ }));
    expect(await screen.findByRole("note")).toHaveTextContent("only for married couples");
  });

  it("counts a partner's account once the household is active", async () => {
    const user = userEvent.setup();
    await seed(
      buildTestProfile({
        age: 50,
        ...married,
        pensionBalances: [100_000],
        pensionAccountOverrides: [{ owner: "spouse" }],
      }),
    );
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    await user.click(await screen.findByRole("tab", { name: /^Partner/ }));
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.getByText(/Household total counted in your plan:/)).toHaveTextContent("\u20aa100,000");
  });
});

describe("PensionSavingsStep — other assets", () => {
  it("says how other assets are used, and tells the user to leave out a home they live in", async () => {
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    const field = await screen.findByLabelText(/^Other assets \(cash, bonds, etc\.\)/);
    const help = document.getElementById(field.getAttribute("aria-describedby")!.split(" ")[0])!;
    expect(help).toHaveTextContent("money you can spend at any time, growing at the plan's return");
    expect(help).toHaveTextContent("Leave out a home you live in and any property you do not plan to sell.");
    expect(help).not.toHaveTextContent("Counted once for the whole household");
  });

  it("keeps the household note beside it for a couple", async () => {
    await saveProfileToDb(buildTestProfile({ age: 50, maritalStatus: "married", spouse: { age: 48 } }));
    renderWithProviders(<PensionSavingsStep />, { route: "/my-data/pension-savings" });

    const field = await screen.findByLabelText(/^Other assets \(cash, bonds, etc\.\)/);
    const help = document.getElementById(field.getAttribute("aria-describedby")!.split(" ")[0])!;
    expect(help).toHaveTextContent("Leave out a home you live in");
    expect(help).toHaveTextContent("Counted once for the whole household, not per person.");
  });
});
