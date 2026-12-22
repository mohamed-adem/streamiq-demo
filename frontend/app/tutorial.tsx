import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Lock, LockOpen, X } from "lucide-react";
import { DayMeter } from "./courtside";
import "./tutorial.css";

const lessons = [
  "Find a light night",
  "Which pickup scores more?",
  "Choose a possible drop",
  "Time the second pickup",
  "Count what you give up",
];
const tips = [
  [
    "How do I get a pickup recommendation?",
    "Tap Recommend pickups on Schedule or open Optimizer. Auto considers the two healthy players with the lowest positive season averages. Review the dates, adds, drops and projected starts. Adjust plan lets you select your own drops or save pickups for later.",
  ],
  [
    "How do I refresh my roster?",
    "Demo mode stays on a fixed week. After personal setup, choose Sync with ESPN API in the StreamIQ Chrome extension. Then open Sync here and choose Check for new import. Check the timestamp and remaining pickups before planning.",
  ],
  [
    "What do the grid numbers mean?",
    "FP/G is fantasy points per game. GP counts scheduled games for the full week. @ means away and a dash means no game. Tap a day to filter the roster, then tap it again to clear. Tap a player for projected starts.",
  ],
  [
    "Does the optimizer favor more games?",
    "Best sequence adds up points from every eligible start and subtracts what you lose by dropping or benching other players. Equal point totals favor more playable starts, then fewer pickups. Check Games, Starts and Points in Optimizer to see all three differences.",
  ],
  [
    "Why do I have more games than starts?",
    "A game counts even if the player is injured or every eligible lineup slot is taken. Starts count only games that fit your lineup. Check the date and projection control under your team name for injury scenarios.",
  ],
  [
    "How are lost games counted?",
    "Each drop shows the games left from that day through Sunday. If you add a player Tuesday and drop him Saturday, you’ll see any weekend games you give up. The weekly total compares your plan with keeping your original roster, so those weekend games are excluded. Expand a day under Daily lineups to see which starts you lose.",
  ],
  [
    "How do I test my own move?",
    "Open Optimizer and choose Test a swap. Set the move date, drop and add. Change the eligible drops below the controls. Use Players to exclude free agents.",
  ],
  [
    "Where do I check the matchup?",
    "Matchup compares projected scores and starts for both rosters. In Research you can find rising players, test trades and review tracked plans. Confirm game locks and player availability in ESPN before making a move.",
  ],
];

function VolumeLesson({
  example,
  select,
}: {
  example: number;
  select: (value: number) => void;
}) {
  const cases = [
    {
      label: "All fit",
      starts: 3,
      rate: 22,
      reason:
        "Three starts at 22 give you 66 points. That beats two starts at 30 by 6.",
    },
    {
      label: "One benched",
      starts: 2,
      rate: 22,
      reason:
        "One game falls on a full night and stays on the bench. Two starts at 30 win by 16 points.",
    },
    {
      label: "Tie",
      starts: 3,
      rate: 20,
      reason:
        "Both pickups project for 60 points. Best sequence favors the three starts. If starts also tie, it prefers fewer pickups.",
    },
  ];
  const { starts, rate, reason } = cases[example];
  return (
    <>
      <p>
        You’d drop the same player either way. Try each scenario to see when an
        extra game beats a higher scoring average.
      </p>
      <div className="guideChoice volumeChoice">
        {cases.map(({ label }, i) => (
          <button
            key={label}
            aria-pressed={i === example}
            onClick={() => select(i)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="guideLedger volumeLedger">
        {[
          [3, starts, rate],
          [2, 2, 30],
        ].map(([games, played, points]) => {
          const chosen = games === (starts * rate >= 60 ? 3 : 2);
          return (
            <div className={chosen ? "bestLine" : ""} key={games}>
              <span>
                {games} games
                {chosen && <Check size={15} aria-label="Preferred" />}
              </span>
              <b>
                {played} starts × {points}
              </b>
              <b>{played * points} pts</b>
            </div>
          );
        })}
      </div>
      <p className="guideFeedback" role="status">
        {reason}
      </p>
      <p>
        <b>Optimizer → Best sequence</b> maximizes projected points across the
        week. A bench game adds zero.
      </p>
    </>
  );
}

export function Tutorial({ close: dismiss }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => {
    dialog.current?.close();
    dismiss();
  };
  const heading = useRef<HTMLHeadingElement>(null);
  const [example, select] = useState(0);
  const [step, setStep] = useState(0);
  const [help, setHelp] = useState(false);
  const [day, chooseDay] = useState("");
  const [unlocked, unlock] = useState(false);
  const [saturday, setSaturday] = useState(true);
  const last = step === lessons.length - 1;
  // Fixed Week 10 practice lineup. Neither this exercise nor its controls use the planner API.
  const wardStarts = saturday ? 2 : 1;
  const added = 3 * 22.3 + wardStarts * 24.8;
  const lost = 3 * 15.9;
  const net = added - lost;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    dialog.current?.scrollTo(0, 0);
  }, [step, help]);
  return (
    <dialog
      className="guide"
      aria-labelledby="lesson"
      ref={dialog}
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="guideWrap">
        <div className="guideTop">
          <button aria-pressed={!help} onClick={() => setHelp(false)}>
            Tutorial
          </button>
          <button aria-pressed={help} onClick={() => setHelp(true)}>
            Quick help
          </button>
          <button aria-label="Close tutorial" onClick={close}>
            <X size={19} />
          </button>
        </div>
        <div className="guideBody">
          {!help && (
            <div className="guideSteps" aria-label="Tutorial steps">
              {lessons.map((label, i) => (
                <button
                  key={label}
                  aria-label={"Step " + (i + 1) + ", " + label}
                  aria-current={i === step ? "step" : undefined}
                  className={i <= step ? "reached" : ""}
                  onClick={() => setStep(i)}
                />
              ))}
            </div>
          )}
          <div className="guideOverline">
            {help
              ? "StreamIQ"
              : "Practice · Week 10 · " + (step + 1) + " of " + lessons.length}
          </div>
          <h2 id="lesson" ref={heading} tabIndex={-1}>
            {help ? "Quick help" : lessons[step]}
          </h2>
          {help ? (
            tips.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))
          ) : (
            <>
              {step === 0 && (
                <>
                  <p>
                    Streaming means picking up a player for a few games. Which
                    night gives a new player the best chance to start?
                  </p>
                  <div className="guideDays">
                    {(["Mon", "Tue", "Wed"] as const).map((d, i) => (
                      <button
                        key={d}
                        aria-pressed={day === d}
                        onClick={() => chooseDay(d)}
                      >
                        <b>
                          {d} {21 + i}
                        </b>
                        <DayMeter n={[7, 2, 12][i]} />
                      </button>
                    ))}
                  </div>
                  <p className="guideFeedback" role="status">
                    {day === "Tue"
                      ? "Tuesday has eight open slots. Check position eligibility before counting a start."
                      : day === "Wed"
                        ? "Wednesday has 12 scheduled players for 10 slots. At least two can’t start. Try the lightest day."
                        : day === "Mon"
                          ? "Monday has three open slots. Another day has eight."
                          : "Tap a day above. Each bar shows scheduled players against ten starting slots."}
                  </p>
                  <p>
                    Tap <b>Recommend pickups</b> on Schedule to get a plan
                    through Sunday. You can also open <b>Optimizer</b> directly.
                  </p>
                </>
              )}
              {step === 1 && <VolumeLesson example={example} select={select} />}
              {step === 2 && (
                <>
                  <p>
                    Auto checks the two lowest healthy season averages. Tap Auto
                    to protect a player, or use <b>Adjust plan</b> to pick your
                    own list. Try unlocking Hale below.
                  </p>
                  <button
                    className="guidePlayer"
                    aria-pressed={unlocked}
                    aria-label="Allow dropping Sam Hale in practice"
                    onClick={() => unlock(!unlocked)}
                  >
                    <span className="monogram" aria-hidden="true">
                      ATL
                    </span>
                    <span>
                      <b>Sam Hale</b>
                      <small>ATL · C · 15.9 FP/G</small>
                    </span>
                    <span>
                      {unlocked ? "Unlocked" : "Locked"}
                      {unlocked ? <LockOpen size={17} /> : <Lock size={17} />}
                    </span>
                  </button>
                  <p className="guideFeedback" role="status">
                    {unlocked
                      ? "The optimizer can now try adding Dean Fox on Tuesday. Hale’s three projected starts would cost you 47.7 points."
                      : "Tap the lock in this practice row. You can tap it again to protect Hale."}
                  </p>
                  <p>
                    This example stays separate from your team. StreamIQ never
                    submits a move to ESPN.
                  </p>
                </>
              )}
              {step === 3 && (
                <>
                  <p>
                    With Hale unlocked, Dean Fox takes his spot for Tuesday,
                    Wednesday and Friday. When should Ben Ward replace Fox?
                  </p>
                  <div className="guideChoice">
                    {[true, false].map((s) => (
                      <button
                        key={String(s)}
                        aria-pressed={saturday === s}
                        onClick={() => setSaturday(s)}
                      >
                        {s ? "Sat 26" : "Sun 27"}
                      </button>
                    ))}
                  </div>
                  <div className="guideTimeline">
                    {["Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => (
                      <div key={d}>
                        <small>{d}</small>
                        <b
                          className={
                            i === 2 || (i === 4 && !saturday)
                              ? "off"
                              : i < 4
                                ? "first"
                                : "second"
                          }
                        >
                          {i === 2 || (i === 4 && !saturday)
                            ? "–"
                            : i < 4
                              ? "Fox"
                              : "Ward"}
                        </b>
                      </div>
                    ))}
                  </div>
                  <p className="guideFeedback" role="status">
                    {saturday
                      ? "Saturday gives Ward two starts. Waiting until Sunday costs one start worth 24.8 points."
                      : "Sunday gives Ward one start. Switch to Saturday to see how to get both games."}
                  </p>
                  <p>
                    Optimizer picks the dates automatically. Choose{" "}
                    <b>Test a swap</b> to try your own date.
                  </p>
                </>
              )}
              {step === 4 && (
                <>
                  <p>
                    Adding Ward on {saturday ? "Saturday" : "Sunday"} gives you{" "}
                    {3 + wardStarts} games in place of Hale’s three. All of them
                    fit the lineup this week.
                  </p>
                  <div className="guideLedger">
                    <div>
                      <span>Added · Fox and Ward</span>
                      <b>+{3 + wardStarts} starts</b>
                      <b>+{added.toFixed(1)}</b>
                    </div>
                    <div className="lostLine">
                      <span>Lost · Hale</span>
                      <b>−3 starts</b>
                      <b>−{lost.toFixed(1)}</b>
                    </div>
                    <div>
                      <span>Net · 2 pickups</span>
                      <b>
                        +{wardStarts} {wardStarts === 1 ? "start" : "starts"}
                      </b>
                      <b>+{net.toFixed(1)} pts</b>
                    </div>
                  </div>
                  <p className="guideFeedback">
                    The practice projection goes from 896 to{" "}
                    {(896 + net).toFixed(1)} points.{" "}
                    {saturday
                      ? "Waiting until Sunday would give you +44.0 points."
                      : "Go back and try Saturday to gain another 24.8 points."}
                  </p>
                  <p>
                    For your team, check <b>Sync</b> for fresh data, then verify
                    pickup limits, availability and game locks in ESPN.
                  </p>
                </>
              )}
            </>
          )}
        </div>
        <div className="guideBottom">
          {help ? (
            <button onClick={() => setHelp(false)}>
              <ArrowLeft size={15} /> Tutorial
            </button>
          ) : step === 0 ? (
            <button onClick={close}>Skip</button>
          ) : (
            <button onClick={() => setStep(step - 1)}>
              <ArrowLeft size={15} /> Back
            </button>
          )}
          {help || last ? (
            <button className="guideNext" onClick={close}>
              Done <Check size={16} />
            </button>
          ) : (
            <button className="guideNext" onClick={() => setStep(step + 1)}>
              Next <ArrowRight size={16} />
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
