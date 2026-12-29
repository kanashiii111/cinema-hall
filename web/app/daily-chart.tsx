"use client";
import {
  BarChart,
  Bar,
  ResponsiveContainer,
  CartesianGrid,
  Tooltip,
  Legend,
  XAxis,
  YAxis,
} from "recharts";
type Data = { date: string; tickets: number; visits: number };
export default function DailyChart({ data }: { data: Data[] }) {
  return (
    <div
      className="day-chart"
      aria-label="Билеты и посещения по дням"
      role="group"
    >
      <ResponsiveContainer width="100%" height={285}>
        <BarChart
          data={data}
          margin={{ top: 10, right: 12, bottom: 6, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="date"
            minTickGap={18}
            tickFormatter={(v: string) => v.slice(0, 5)}
            stroke="var(--muted)"
            fontSize={12}
          />
          <YAxis
            width={44}
            allowDecimals={false}
            stroke="var(--muted)"
            fontSize={12}
          />
          <Tooltip
            cursor={{ fill: "var(--soft)" }}
            contentStyle={{
              backgroundColor: "var(--paper)",
              borderColor: "var(--line)",
              borderRadius: 12,
            }}
          />
          <Legend />
          <Bar
            dataKey="tickets"
            name="Билеты"
            fill="var(--accent)"
            maxBarSize={48}
            isAnimationActive={false}
            radius={[5, 5, 0, 0]}
          />
          <Bar
            dataKey="visits"
            name="Посещения"
            fill="var(--visits)"
            maxBarSize={48}
            isAnimationActive={false}
            radius={[5, 5, 0, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
