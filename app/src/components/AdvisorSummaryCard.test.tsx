import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pinEngineClock } from "../domain";
import i18n from "../i18n";
import { buildTestProfile } from "../test/domainFixtures";
import { stubDownloads } from "../test/stubDownloads";
import { createEmptyPensionAccount } from "../types";
import { AdvisorSummaryCard } from "./AdvisorSummaryCard";

afterEach(async () => {
  pinEngineClock(null);
  vi.restoreAllMocks();
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

function sampleProfile() {
  const profile = buildTestProfile({
    age: 52,
    gender: "male",
    maritalStatus: "married",
    pensionBalances: [],
  });
  profile.pensionSavings.accounts = [
    {
      ...createEmptyPensionAccount(),
      owner: "self",
      providerName: "Menora Mivtachim",
      policyNumber: "POL-998877",
      productCategory: "generalPension",
      accountStatus: "activeContributing",
      joinDate: "2004-02-01",
      totalAccumulatedBalance: 1_512_345,
    },
    {
      ...createEmptyPensionAccount(),
      owner: "self",
      providerName: "Harel Insurance",
      policyNumber: "POL-445566",
      productCategory: "generalPension",
      accountStatus: "paidUpFrozen",
      joinDate: "2010-06-01",
      totalAccumulatedBalance: 987_655,
      legacyPolicyModel: "adif",
      annuityParameters: {
        ...createEmptyPensionAccount().annuityParameters,
        hasGuaranteedFactor: true,
      },
      balanceBreakdown: {
        pre2008CapitalBalance: 250_000,
        post2008AnnuityBalance: 737_655,
        tikun190CapitalBalance: null,
        severanceBalance: null,
      },
    },
    {
      ...createEmptyPensionAccount(),
      owner: "self",
      providerName: "Meitav",
      productCategory: "studyFund",
      accountStatus: "activeContributing",
      joinDate: "2015-01-01",
      totalAccumulatedBalance: 1_900_000,
      hasActiveLoan: true,
    },
  ];
  return profile;
}

describe("AdvisorSummaryCard", () => {
  it("renders nothing when the person has no accounts", () => {
    const profile = buildTestProfile({ pensionBalances: [] });
    const { container } = render(
      <AdvisorSummaryCard profile={profile} person="self" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows categories with account/provider counts, general info, flags, and never leaks exact balances or provider names", () => {
    pinEngineClock(new Date("2026-06-15T12:00:00Z"));
    const profile = sampleProfile();
    const { container } = render(
      <AdvisorSummaryCard profile={profile} person="self" />,
    );

    // General info & status split
    expect(screen.getByText("Male")).toBeInTheDocument();
    expect(screen.getByText("~1974")).toBeInTheDocument();
    expect(screen.getByText("~22 years (since 2004)")).toBeInTheDocument();
    expect(screen.getByText("3 accounts (2 active, 1 frozen)")).toBeInTheDocument();
    expect(screen.getByText("3 providers")).toBeInTheDocument();

    // Rounded total shown by default (~4.5M for 4.4M total)
    expect(screen.getByText("About ₪4.5 million")).toBeInTheDocument();

    // Category legend combines accounts and shows account + provider counts
    expect(screen.getByText("General pension fund")).toBeInTheDocument();
    expect(screen.getByText("(2 accounts, 2 providers)")).toBeInTheDocument();
    expect(screen.getByText("Study fund (Keren Hishtalmut)")).toBeInTheDocument();
    expect(screen.getByText("(1 account, 1 provider)")).toBeInTheDocument();

    // Legacy & special-rights flags
    expect(screen.getByText("Legacy policy: Adif")).toBeInTheDocument();
    expect(screen.getByText("Guaranteed conversion factor (1 account)")).toBeInTheDocument();
    expect(screen.getByText("Pre-2008 capital layer")).toBeInTheDocument();
    expect(screen.getByText("Active loan (1 account)")).toBeInTheDocument();

    // Privacy check: zero exact balances, provider names, or policy numbers anywhere in DOM
    const allText = container.textContent ?? "";
    expect(allText).not.toContain("1,512,345");
    expect(allText).not.toContain("987,655");
    expect(allText).not.toContain("1,900,000");
    expect(allText).not.toContain("4,400,000");
    expect(allText).not.toContain("Menora");
    expect(allText).not.toContain("Harel");
    expect(allText).not.toContain("Meitav");
    expect(allText).not.toContain("POL-998877");
  });

  it("hides approximate total in both UI and copied text when toggled off", async () => {
    pinEngineClock(new Date("2026-06-15T12:00:00Z"));
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const profile = sampleProfile();
    render(<AdvisorSummaryCard profile={profile} person="self" />);

    const toggle = screen.getByLabelText("Show approximate total");
    expect(toggle).toBeChecked();

    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(screen.queryByText("About ₪4.5 million")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy summary" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).not.toContain("4.5 million");
    expect(copied).not.toContain("Menora");
    expect(copied).toContain("General pension fund (2 accounts, 2 providers)");
    expect(copied).toContain("Legacy policy: Adif");
  });

  it("downloads a PNG image when Download PNG is clicked", async () => {
    const user = userEvent.setup();
    const downloads = stubDownloads();
    const fakeCtx = {
      scale: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      textAlign: "left",
      textBaseline: "alphabetic",
      direction: "ltr",
    } as unknown as CanvasRenderingContext2D;

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeCtx);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob(["png"], { type: "image/png" }));
    });

    try {
      render(<AdvisorSummaryCard profile={sampleProfile()} person="self" />);
      await user.click(screen.getByRole("button", { name: "Download PNG" }));
      await waitFor(() => expect(downloads.count()).toBe(1));
    } finally {
      downloads.restore();
    }
  });

  it("renders cleanly in Hebrew and Russian without leaking exact figures", async () => {
    pinEngineClock(new Date("2026-06-15T12:00:00Z"));
    await act(async () => {
      await i18n.changeLanguage("he");
    });
    const { rerender, container } = render(
      <AdvisorSummaryCard profile={sampleProfile()} person="self" />,
    );
    expect(screen.getByRole("heading", { name: "תקציר למשא ומתן עם יועץ פנסיוני" })).toBeInTheDocument();
    expect(container.textContent).not.toContain("1,512,345");

    await act(async () => {
      await i18n.changeLanguage("ru");
    });
    rerender(<AdvisorSummaryCard profile={sampleProfile()} person="self" />);
    expect(
      screen.getByRole("heading", { name: "Краткая сводка для пенсионного консультанта" }),
    ).toBeInTheDocument();
    expect(container.textContent).toContain("2 счёта, 2 компании");
  });
});
