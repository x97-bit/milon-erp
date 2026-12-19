/**
 * HR overview charts. Kept in their own chunk so the HR workspace opens without
 * downloading the charting library (~110KB gzip); the chart areas keep their
 * fixed 250px height while it loads, so nothing shifts.
 */
import { PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip, Legend } from "recharts";

const tooltipStyle = { borderRadius: "3px", border: "1px solid #c9c3b8", boxShadow: "none", background: "#ffffff" };

export function AttendancePieChart({ data }: { data: Array<{ name: string; value: number; color: string }> }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          innerRadius={50}
          outerRadius={90}
          paddingAngle={3}
          dataKey="value"
          label={({ name, value }) => `${name}: ${value}`}
          labelLine={false}
        >
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.color} />
          ))}
        </Pie>
        <RechartsTooltip contentStyle={tooltipStyle} />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function RewardsBarChart({ data }: { data: Array<{ name: string; amount: number; count: number }> }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical">
        <XAxis type="number" tick={{ fontSize: 12 }} />
        <YAxis type="category" dataKey="name" tick={{ fontSize: 12 }} width={70} />
        <RechartsTooltip
          contentStyle={tooltipStyle}
          formatter={(value: number) => [`${value.toLocaleString("en-US")} د.ع`, "المبلغ"]}
        />
        <Bar dataKey="amount" radius={[0, 3, 3, 0]}>
          <Cell fill="#2b7a4b" />
          <Cell fill="#c2362b" />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

