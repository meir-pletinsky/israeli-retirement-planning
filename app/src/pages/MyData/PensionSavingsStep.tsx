import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { useProfile } from "../../app/ProfileContext";
import { AdvisorSummaryCard } from "../../components/AdvisorSummaryCard";
import { ConfirmModal } from "../../components/ConfirmModal";
import { FormModal } from "../../components/FormModal";
import { NumberField } from "../../components/fields/NumberField";
import { TaxByAgeCard } from "../../components/TaxByAgeCard";
import { aggregatePensionBalance, buildTaxByAge, isHouseholdActive } from "../../domain";
import { DEFAULT_MIN_AUM_MILLIONS, usePensionProducts } from "../../pensionProducts";
import { createEmptyPensionAccount, type PensionAccount } from "../../types";
import { useActivePerson, type Person } from "./activePerson";
import { CollapsibleFieldLegend } from "./FieldLegend";
import { PensionAccountForm } from "./PensionAccountForm";
import { PensionCompareModal } from "./PensionCompareModal";
import { PensionDealFinderPanel } from "./PensionDealFinderPanel";
import { PensionSummaryTable } from "./PensionSummaryTable";
import { accountsOf, sumBalances, withoutAccount } from "./pensionPeople";
import { PersonTabs, type PersonTab } from "./PersonTabs";
import { StepFooter } from "./StepFooter";
import { formatWholeCurrency } from "./summaryFormat";

const PEOPLE: Person[] = ["self", "spouse"];
const FIELDS = "myData.steps.pensionSavings";

export function PensionSavingsStep() {
  const { t } = useTranslation();
  const { profile, updateProfile } = useProfile();
  const { pensionSavings } = profile;
  const { accounts } = pensionSavings;
  const currency = t("common.currencySymbol");
  const householdActive = isHouseholdActive(profile);
  const isMarried = profile.personal.maritalStatus === "married";
  // Accounts can belong to either person; keep the partner's tab while any
  // account is still marked as theirs after a status change.
  const showPeople = isMarried || accounts.some((account) => account.owner === "spouse");

  const { person: selectedPerson, setPerson } = useActivePerson();
  const person: Person = showPeople ? selectedPerson : "self";
  const visibleAccounts = accountsOf(accounts, person);
  const taxByAge = useMemo(() => buildTaxByAge(profile, person), [profile, person]);
  const { data: pensionProducts } = usePensionProducts();
  const [minAumMillions, setMinAumMillions] = useState(DEFAULT_MIN_AUM_MILLIONS);
  const [comparingAccountId, setComparingAccountId] = useState<string | null>(null);
  const comparingAccount = useMemo(
    () => (comparingAccountId ? (accounts.find((a) => a.id === comparingAccountId) ?? null) : null),
    [accounts, comparingAccountId],
  );
  const [editingAccount, setEditingAccount] = useState<PensionAccount | null>(
    null,
  );
  const [removingId, setRemovingId] = useState<string | null>(null);

  function saveAccounts(next: PensionAccount[]) {
    updateProfile({ pensionSavings: { ...pensionSavings, accounts: next } });
  }

  function handleSave() {
    if (!editingAccount) return;
    const exists = accounts.some((a) => a.id === editingAccount.id);
    saveAccounts(
      exists
        ? accounts.map((a) => (a.id === editingAccount.id ? editingAccount : a))
        : [...accounts, editingAccount],
    );
    // Follow an account that was moved to the other person.
    if (showPeople) setPerson(editingAccount.owner);
    setEditingAccount(null);
  }

  function handleRemove(id: string) {
    updateProfile({ pensionSavings: withoutAccount(pensionSavings, id) });
    setRemovingId(null);
  }

  const tabs: PersonTab[] = PEOPLE.map((p) => {
    const own = accountsOf(accounts, p);
    return {
      person: p,
      detail: own.length === 0 ? t("myData.person.noAccounts") : formatWholeCurrency(sumBalances(own), currency),
    };
  });

  const importTarget = showPeople ? `/import/clearing-house?owner=${person}` : "/import/clearing-house";

  const panel = (
    <>
      {showPeople && person === "spouse" && !householdActive && (
        <p
          role="note"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        >
          {t(isMarried ? `${FIELDS}.partnerNotCountedMarried` : `${FIELDS}.partnerNotCountedUnmarried`)}{" "}
          <Link to="/my-data/personal" className="font-semibold underline">
            {t(`${FIELDS}.goToPersonal`)}
          </Link>
        </p>
      )}

      <PensionSummaryTable
        title={t(showPeople ? `${FIELDS}.accountsTitleFor.${person}` : `${FIELDS}.accountsTitle`)}
        accounts={visibleAccounts}
        reports={pensionSavings.reports}
        pensionProducts={pensionProducts}
        onCompare={(account) => setComparingAccountId(account.id)}
        onEdit={setEditingAccount}
        onRemove={(account) => setRemovingId(account.id)}
        toolbar={
          <div className="flex flex-wrap gap-2">
            <Link
              to={importTarget}
              className="btn btn-sm btn-secondary text-brand-800"
            >
              {t(showPeople ? `clearingHouse.entryButtonFor.${person}` : "clearingHouse.entryButton")}
            </Link>
            <button
              type="button"
              onClick={() => setEditingAccount({ ...createEmptyPensionAccount(), owner: person })}
              className="btn btn-sm btn-primary"
            >
              {t(`${FIELDS}.addAccount`)}
            </button>
          </div>
        }
        emptyMessage={
          <div className="flex max-w-lg flex-col gap-3">
            <section
              aria-labelledby="clearing-house-entry-title"
              className="flex flex-col gap-1 rounded-lg border border-brand-200 bg-brand-50/60 p-3"
            >
              <h3 id="clearing-house-entry-title" className="text-sm font-semibold text-brand-900">
                {t("clearingHouse.entryTitle")}
              </h3>
              <p className="text-xs leading-relaxed text-slate-600">{t("clearingHouse.entryBody")}</p>
            </section>
            <p className="rounded-md border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-500">
              {t(person === "spouse" ? `${FIELDS}.noAccountsSpouse` : `${FIELDS}.noAccounts`)}
            </p>
          </div>
        }
      >
        {visibleAccounts.length > 0 && (
          <p className="mt-3 text-xs text-slate-500">{t("clearingHouse.entryHint")}</p>
        )}
      </PensionSummaryTable>

      <AdvisorSummaryCard
        profile={profile}
        person={person}
        pensionProducts={pensionProducts}
      />

      <PensionDealFinderPanel
        profile={profile}
        accounts={visibleAccounts}
        reports={pensionSavings.reports}
        pensionProducts={pensionProducts}
        minAumMillions={minAumMillions}
        onChangeMinAum={setMinAumMillions}
        onCompare={(account) => setComparingAccountId(account.id)}
        onEdit={setEditingAccount}
      />

      <TaxByAgeCard taxByAge={taxByAge} />
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      {showPeople && (
        <p className="text-sm text-slate-700">
          {t("myData.person.householdTotal")}{" "}
          <span dir="ltr" className="font-semibold text-slate-900">
            {formatWholeCurrency(aggregatePensionBalance(profile), currency)}
          </span>
        </p>
      )}

      {showPeople ? (
        <PersonTabs id="pension" tabs={tabs} active={person} onChange={setPerson}>
          {panel}
        </PersonTabs>
      ) : (
        <div className="flex flex-col gap-4">{panel}</div>
      )}

      <div className="flex max-w-lg flex-col gap-4">
        <NumberField
          id="other-assets"
          label={t(`${FIELDS}.otherAssets`)}
          helperText={[t(`${FIELDS}.otherAssetsHelp`), showPeople ? t(`${FIELDS}.otherAssetsShared`) : null]
            .filter(Boolean)
            .join(" ")}
          value={pensionSavings.otherAssets}
          onChange={(otherAssets) =>
            updateProfile({ pensionSavings: { ...pensionSavings, otherAssets } })
          }
          suffix={currency}
        />

        <StepFooter currentKey="pension-savings" />
      </div>

      <FormModal
        open={editingAccount !== null}
        title={
          showPeople
            ? t(`${FIELDS}.accountFormTitleFor`, {
                person: t(`myData.person.${editingAccount?.owner ?? person}`),
              })
            : t(`${FIELDS}.accountFormTitle`)
        }
        closeLabel={t("common.close")}
        onClose={() => setEditingAccount(null)}
        note={<CollapsibleFieldLegend />}
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditingAccount(null)}
              className="btn btn-ghost text-slate-700 hover:bg-slate-100"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="btn btn-primary"
            >
              {t("common.save")}
            </button>
          </>
        }
      >
        {editingAccount && (
          <PensionAccountForm
            account={editingAccount}
            showOwner={showPeople}
            pensionProducts={pensionProducts}
            onChange={(patch) =>
              setEditingAccount({ ...editingAccount, ...patch })
            }
          />
        )}
      </FormModal>

      <PensionCompareModal
        account={comparingAccount}
        profile={profile}
        pensionProducts={pensionProducts}
        minAumMillions={minAumMillions}
        onChangeMinAum={setMinAumMillions}
        onEditAccount={setEditingAccount}
        onClose={() => setComparingAccountId(null)}
      />

      <ConfirmModal
        open={removingId !== null}
        title={t(`${FIELDS}.removeConfirmTitle`)}
        body={t(`${FIELDS}.removeConfirmBody`)}
        confirmLabel={t("common.confirm")}
        cancelLabel={t("common.cancel")}
        onCancel={() => setRemovingId(null)}
        onConfirm={() => removingId && handleRemove(removingId)}
      />
    </div>
  );
}
