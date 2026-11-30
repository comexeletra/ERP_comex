"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { DEFAULT_E2E_FLOW_CONFIG } from "../lib/e2e-flow";
import { isOnboardingStage, ONBOARDING_SCREENS, onboardingProcessSections, type OnboardingProcessSection,
  type OnboardingProcessSectionGroup, type OnboardingStage } from "../lib/onboarding";
import { useI18n } from "./I18nProvider";
import { useOnboardingStages } from "./OnboardingStageChips";
import OnboardingVideo from "./OnboardingVideo";
import OnboardingWalkthrough from "./OnboardingWalkthrough";

/**
 * Chapter 2, laid out like chapters 3 to 5: the sections of the T0–T5 flow on the side and, beside them, what the
 * chosen section is for and its part of the walkthrough over HML prints. A stage takes its name, owner and deadline
 * from the End to End model in its default scenario (Não MTS, by sea), so a new target there reaches the guide by
 * itself; the note above the list names that scenario.
 */
export default function OnboardingProcess() {
  const { m } = useI18n();
  const t = m.onboarding.process;
  const stages = useOnboardingStages();
  const sections = onboardingProcessSections();
  const [selected, setSelected] = useState<OnboardingProcessSection>(sections[0].section);
  const nameOf = (section: OnboardingProcessSection) =>
    isOnboardingStage(section) ? stages.label(section) : t.sections[section].name;
  const current = sections.find(item => item.section === selected) ?? sections[0];

  return <>
    <h2 id="onboarding-process">{t.heading}</h2>
    <p className="onboarding-lead">{t.lead}</p>
    <p className="onboarding-list-note">{t.scenarioNote}</p>
    <div className="onboarding-screens">
      <ul className="onboarding-screen-list" aria-label={t.listLabel}>
        {sections.map(item => <li key={item.section}>
          <button type="button" aria-pressed={item.section === selected} onClick={() => setSelected(item.section)}
            className={item.section === selected ? "onboarding-screen-option is-current" : "onboarding-screen-option"}>
            <strong>{nameOf(item.section)}</strong>
            <span className="onboarding-option-hint">{t.sections[item.section].hint}</span>
            {isOnboardingStage(item.section) && <StageFacts stage={item.section} />}
          </button>
        </li>)}
      </ul>
      {/* A new section starts its part of the walkthrough from the first step. */}
      <OnboardingProcessDetail key={current.section} group={current} name={nameOf(current.section)} />
    </div>
    <OnboardingVideo slot="process" />
  </>;
}

/**
 * Owner and deadline of a stage, each with a visible label. T0 has no duration: it starts the flow a horizon before
 * the need date. T3 and T4 depend on the scenario, so their deadline names it and the owner leaves it out.
 */
function StageFacts({ stage }: { stage: OnboardingStage }) {
  const { m } = useI18n();
  const t = m.onboarding.process;
  const phase = useOnboardingStages().phase(stage);
  const owner = stage === "T3" || stage === "T4" ? t.owners[stage] : phase.owner;
  const deadline = stage === "T0" ? t.startValue(DEFAULT_E2E_FLOW_CONFIG.horizonte)
    : stage === "T3" || stage === "T4" ? `${phase.lt} (${t.scenario[stage]})` : phase.lt;
  return <span className="onboarding-option-facts">
    <span className="onboarding-option-label">{t.owner}</span>
    <span>{owner}</span>
    <span className="onboarding-option-label">{stage === "T0" ? t.start : t.deadline}</span>
    <span>{deadline}</span>
  </span>;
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
