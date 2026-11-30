"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { buildE2eFlow, DEFAULT_E2E_FLOW_CONFIG, type E2ePhase } from "../lib/e2e-flow";
import { isOnboardingStage, ONBOARDING_SCREENS, ONBOARDING_STAGES, onboardingProcessSections,
  type OnboardingProcessSection, type OnboardingProcessSectionGroup } from "../lib/onboarding";
import { useI18n } from "./I18nProvider";
import OnboardingVideo from "./OnboardingVideo";
import OnboardingWalkthrough from "./OnboardingWalkthrough";

/**
 * Chapter 2, laid out like chapters 3 to 5: the sections of the T0–T5 flow on the side and, beside them, what the
 * chosen section is for and its part of the walkthrough over HML prints. A stage takes its name, owner and deadline
 * from the End to End model, so a new target there reaches the guide by itself.
 */
export default function OnboardingProcess() {
  const { m } = useI18n();
  const t = m.onboarding;
  // Default scenario of the End to End screen: Não MTS, by sea.
  const model = buildE2eFlow(DEFAULT_E2E_FLOW_CONFIG, { mts: false, air: false }, m);
  const sections = onboardingProcessSections();
  const [selected, setSelected] = useState<OnboardingProcessSection>(sections[0].section);
  const phaseOf = (section: OnboardingProcessSection): E2ePhase | null =>
    isOnboardingStage(section) ? model.phases[ONBOARDING_STAGES.indexOf(section)] : null;
  const nameOf = (section: OnboardingProcessSection) => {
    const phase = phaseOf(section);
    return phase ? `${phase.code} · ${phase.name}` : t.process.sections[section as "overview" | "tracking"].name;
  };
  const current = sections.find(item => item.section === selected) ?? sections[0];

  return <>
    <h2 id="onboarding-process">{t.process.heading}</h2>
    <p className="onboarding-lead">{t.process.lead}</p>
    <div className="onboarding-screens">
      <ul className="onboarding-screen-list" aria-label={t.process.listLabel}>
        {sections.map(item => {
          const phase = phaseOf(item.section);
          return <li key={item.section}>
            <button type="button" aria-pressed={item.section === selected} onClick={() => setSelected(item.section)}
              className={item.section === selected ? "onboarding-screen-option is-current" : "onboarding-screen-option"}>
              <strong>{nameOf(item.section)}</strong>
              <span className="onboarding-stage-chips">
                {phase ? <>
                  <span className="badge badge-info badge-sm"><span className="sr-only">{t.process.owner}: </span>{phase.owner}</span>
                  <span className="badge badge-info badge-sm"><span className="sr-only">{t.process.deadline}: </span>{phase.lt}</span>
                </> : <span className="badge badge-info badge-sm">{t.screens.everyStage}</span>}
              </span>
            </button>
          </li>;
        })}
      </ul>
      {/* A new section starts its part of the walkthrough from the first step. */}
      <OnboardingProcessDetail key={current.section} group={current} name={nameOf(current.section)} />
    </div>
    <OnboardingVideo slot="process" />
  </>;
}

function OnboardingProcessDetail({ group, name }: { group: OnboardingProcessSectionGroup; name: string }) {
  const { m } = useI18n();
  const t = m.onboarding;
  const titleId = useId();
  const item = t.process.sections[group.section];
  const steps = t.process.steps.slice(group.first, group.first + group.steps.length);
  const screen = ONBOARDING_SCREENS.find(entry => entry.key === group.screen);
  const screenName = m.sidebar.items[group.screen];

  return <article className="card onboarding-screen" aria-labelledby={titleId}>
    <div className="onboarding-screen-head">
      <h3 id={titleId}>{name}</h3>
      {screen && <Link className="button" href={screen.href}>{t.open(screenName)}</Link>}
    </div>
    <p>{item.summary}</p>
    <p><strong>{t.screens.when}:</strong> {item.when}</p>
    <OnboardingWalkthrough steps={group.steps} texts={steps} name={name} />
  </article>;
}
