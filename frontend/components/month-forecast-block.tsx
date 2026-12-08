// "This month" on Home's total card: so far, the rest of the month and the
// month total, estimated weekday by weekday (shared/monthForecast.ts).
"use client";
import { formatCurrency } from "@/lib/helpers";
import { checkGoal, FORECAST_MIN_DAYS, FORECAST_MIN_SHIFTS, weekdayName, type ForecastConfidence, type MonthForecast } from "@shared/monthForecast";

const CONFIDENCE_LABEL: Record<ForecastConfidence, string> = {
    low: "Low confidence",
    medium: "Medium confidence",
    high: "High confidence",
};

export function MonthForecastBlock({ forecast, soFar, goal, fallback, }: {
    forecast: MonthForecast;
    /** What "so far" shows; defaults to the forecast's own. */
    soFar?: number;
    /** A monthly goal, to show the month total as a share of it. */
    goal?: number | null;
    /** Shown instead of the estimate while there's too little history. */
    fallback?: React.ReactNode;
}) {
    const done = soFar ?? forecast.soFar;
    const total = Math.round((done + forecast.rest) * 100) / 100;
    const tooLittle = forecast.confidence === "low";
    const goalCheck = checkGoal(forecast, goal, done);
    return (<div className="space-y-1.5 rounded-2xl bg-muted px-4 py-3 text-sm" aria-label="This month">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-foreground">This month</span>
        {!tooLittle && (<span className="text-xs text-muted-foreground">{CONFIDENCE_LABEL[forecast.confidence]}</span>)}
      </div>
      <dl className="space-y-1">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">So far</dt>
          <dd className="tabular-nums text-foreground">{formatCurrency(done)}</dd>
        </div>
        {!tooLittle && (<>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Rest of month (est.)</dt>
              <dd className="tabular-nums text-foreground">{formatCurrency(forecast.rest)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="font-medium text-foreground">Month total (est.)</dt>
              <dd className="font-semibold tabular-nums text-foreground">{formatCurrency(total)}</dd>
            </div>
            {goal && goal > 0 ? (<p className="text-right text-xs tabular-nums text-muted-foreground">
                {Math.round((total / goal) * 100)}% of your {formatCurrency(goal)} goal
              </p>) : null}
          </>)}
      </dl>
      {goalCheck && (goalCheck.onTrack ? (<p className="text-sm text-foreground">
            On track for your goal{goalCheck.over >= 1 ? <>, about <span className="font-medium tabular-nums">{formatCurrency(goalCheck.over)}</span> over</> : null}.
          </p>) : (<div className="space-y-0.5 text-sm">
            <p className="text-foreground">
              Short by <span className="font-medium tabular-nums">{formatCurrency(goalCheck.shortBy)}</span>
              {goalCheck.moreShifts > 0 ? <>: about {goalCheck.moreShifts} more {goalCheck.moreShifts === 1 ? "shift" : "shifts"} at your average day ({formatCurrency(goalCheck.averageDay)})</> : null}.
            </p>
            {goalCheck.bestDays.length > 0 && (<p className="text-xs text-muted-foreground">
                Your best days: {goalCheck.bestDays.map(weekdayName).join(", ")}.
              </p>)}
          </div>))}
      {tooLittle && (fallback ?? (<p className="text-xs text-muted-foreground">
            An estimate for the rest of the month starts once you have {FORECAST_MIN_SHIFTS} shifts on at least {FORECAST_MIN_DAYS} days.
          </p>))}
      {!tooLittle && (<p className="text-xs text-muted-foreground">
          {forecast.weeksOfHistory >= 2
                ? `From your last ${forecast.weeksOfHistory} weeks of shifts, by weekday.`
                : "From your shifts so far, by weekday."}
        </p>)}
    </div>);
}
