import { Car, Goal, Home, Palmtree, Plus, ShieldCheck, Sunset, TrendingUp, GraduationCap } from "lucide-react";
import { contributeGoalAction, createGoalAction } from "@/app/actions";
import { FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader, Progress, StatusBadge } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { userQuery } from "@/lib/page";
import { listAccounts } from "@/lib/services/core";
import { listGoals } from "@/lib/services/planning";

export const metadata = { title: "Goals" };
const ICONS: Record<string, typeof Goal> = { emergency_fund: ShieldCheck, home: Home, car: Car, vacation: Palmtree, retirement: Sunset, wealth: TrendingUp, education: GraduationCap, custom: Goal };

export default async function GoalsPage() {
  const { goals, accounts, ctx } = await userQuery(async (db, ctx) => ({ goals: await listGoals(db, ctx.today), accounts: await listAccounts(db), ctx }));
  const fmt = ctx.fmt;
  return (
    <>
      <PageHeader title="Financial goals" sub="Required contributions assume monthly deposits at month-end and the expected annual return you set, compounded monthly." actions={
        <FormDrawerButton label="New goal" icon={<Plus size={16} />} title="New goal" action={createGoalAction} submitLabel="Create goal" fields={[
          { name: "goal_name", label: "Goal name", type: "text", required: true, full: true, placeholder: "e.g. Emergency fund (6 months)" },
          { name: "goal_type", label: "Type", type: "select", required: true, options: Object.keys(ICONS).map((k) => ({ value: k, label: label(k) })) },
          { name: "priority", label: "Priority", type: "select", defaultValue: "medium", options: [{ value: "high", label: "High" }, { value: "medium", label: "Medium" }, { value: "low", label: "Low" }] },
          { name: "target_amount", label: "Target amount", type: "money", required: true },
          { name: "target_date", label: "Target date", type: "date", required: true },
          { name: "expected_return", label: "Expected return (% p.a.)", type: "number", defaultValue: "0", step: "0.1", hint: "Use 0 for cash savings; be conservative." },
          { name: "linked_account_id", label: "Saving into account", type: "select", options: accounts.map((a) => ({ value: a.account_id, label: a.account_name })), placeholder: "Not linked" },
        ]} />
      } />
      {goals.length === 0 ? <div className="card"><EmptyState icon={<Goal size={20} />} title="No goals yet" text="Set a target like an emergency fund, home down-payment or retirement corpus." /></div> : (
        <div className="grid g2">
          {goals.map((g) => {
            const Icon = ICONS[g.goal_type] ?? Goal;
            return (
              <Card key={g.id}>
                <div className="stack">
                  <div className="row-between"><span className="row"><span className="icon-tile" aria-hidden><Icon size={17} /></span><div><strong>{g.goal_name}</strong><div className="meta">{label(g.goal_type)} · {g.priority} priority</div></div></span><StatusBadge status={g.status} /></div>
                  <div className="row-between"><span className="money" style={{ fontSize: 22, fontWeight: 700 }}><Money value={g.current_amount} fmt={fmt} /></span><span className="meta">of <Money value={g.target_amount} fmt={fmt} /></span></div>
                  <Progress percent={g.completion} status={g.status === "achieved" ? "on_track" : undefined} label={`${g.goal_name} progress`} />
                  <div className="grid g3" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
                    <div><div className="meta">Complete</div><strong>{D(g.completion).toFixed(1)}%</strong></div>
                    <div><div className="meta">Target date</div><strong>{formatDate(g.target_date)}</strong></div>
                    <div><div className="meta">Needed / month</div><strong className="money"><Money value={g.required_monthly} fmt={fmt} /></strong></div>
                  </div>
                  <p className="meta" style={{ margin: 0 }}>{g.months_left} months left · assumes {D(g.expected_return).toFixed(1)}% p.a. return</p>
                  <FormDrawerButton className="btn btn-sm" label="Add contribution" title={`Contribute to ${g.goal_name}`} action={contributeGoalAction} submitLabel="Record"
                    intro="Tracks progress toward the goal. Move the actual money with a transfer between accounts if needed." fields={[
                      { name: "goal_id", type: "hidden", defaultValue: g.id },
                      { name: "amount", label: "Amount (negative to withdraw)", type: "text", required: true },
                      { name: "contribution_date", label: "Date", type: "date", required: true, defaultValue: ctx.today },
                      { name: "note", label: "Note", type: "text", full: true },
                    ]} />
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
