import { addDays, differenceInCalendarDays, format, getISODay, isValid, parseISO } from "date-fns";
import type { ScheduleSemester } from "@/lib/schedule-types";

export type OccupiedCourse = {
  studentId: number;
  startPeriod: number;
  endPeriod: number;
};

export type AvailabilityRange = {
  startPeriod: number;
  endPeriod: number;
};

export type AvailabilityPeriod = {
  periodNo: number;
  startTime: string;
  endTime: string;
};

export type TimedAvailabilityRange = AvailabilityRange & {
  startTime: string;
  endTime: string;
  durationMinutes: number;
};

export function resolveTeachingDate(date: string, semester: ScheduleSemester) {
  const parsed = parseISO(date);
  if (!isValid(parsed) || date < semester.startDate || date > semester.endDate) return null;
  const week = Math.floor(differenceInCalendarDays(parsed, parseISO(semester.startDate)) / 7) + 1;
  if (week < 1 || week > semester.weekCount) return null;
  return { week, weekday: getISODay(parsed) };
}

export function resolveDateForWeek(week: number, weekday: number, semester: ScheduleSemester) {
  const start = parseISO(semester.startDate);
  // Each teaching week starts on the semester's first weekday, even for a midweek start.
  const offset = (weekday - getISODay(start) + 7) % 7 + (week - 1) * 7;
  return format(addDays(start, offset), "yyyy-MM-dd");
}

export function contiguousRanges(periods: number[], minimum: number): AvailabilityRange[] {
  if (periods.length === 0) return [];
  const sorted = [...new Set(periods)].sort((a, b) => a - b);
  const ranges: AvailabilityRange[] = [];
  let start = sorted[0];
  let previous = sorted[0];
  for (let index = 1; index <= sorted.length; index += 1) {
    const current = sorted[index];
    if (current === previous + 1) {
      previous = current;
      continue;
    }
    if (previous - start + 1 >= minimum) ranges.push({ startPeriod: start, endPeriod: previous });
    start = current;
    previous = current;
  }
  return ranges;
}

export function calculateAvailability(memberIds: number[], periodNos: number[], occupiedCourses: OccupiedCourse[], minimum: number) {
  const occupiedByMember = new Map(memberIds.map((id) => [id, new Set<number>()]));
  for (const course of occupiedCourses) {
    const occupied = occupiedByMember.get(course.studentId);
    if (!occupied) continue;
    for (let period = course.startPeriod; period <= course.endPeriod; period += 1) occupied.add(period);
  }

  const allDayFreeStudentIds = memberIds.filter((id) => occupiedByMember.get(id)?.size === 0);
  const freeStudentIdsByPeriod = periodNos.map((periodNo) => ({
    periodNo,
    studentIds: memberIds.filter((id) => !occupiedByMember.get(id)?.has(periodNo)),
  }));
  const commonFreePeriods = freeStudentIdsByPeriod
    .filter((item) => item.studentIds.length === memberIds.length)
    .map((item) => item.periodNo);

  return {
    allDayFreeStudentIds,
    freeStudentIdsByPeriod,
    commonFreePeriods,
    ranges: contiguousRanges(commonFreePeriods, minimum),
  };
}

function minutesOfDay(value: string) {
  const [hour = 0, minute = 0] = value.slice(0, 5).split(":").map(Number);
  return hour * 60 + minute;
}

export function addRangeTimes(ranges: AvailabilityRange[], periods: AvailabilityPeriod[]): TimedAvailabilityRange[] {
  const periodByNo = new Map(periods.map((period) => [period.periodNo, period]));
  return ranges.flatMap((range) => {
    const included = periods.filter((period) => period.periodNo >= range.startPeriod && period.periodNo <= range.endPeriod);
    const start = periodByNo.get(range.startPeriod);
    const end = periodByNo.get(range.endPeriod);
    if (!start || !end || included.length !== range.endPeriod - range.startPeriod + 1) return [];
    return [{
      ...range,
      startTime: start.startTime.slice(0, 5),
      endTime: end.endTime.slice(0, 5),
      durationMinutes: included.reduce((total, period) => total + minutesOfDay(period.endTime) - minutesOfDay(period.startTime), 0),
    }];
  });
}

// Preserve the original period-based ranges for old clients. Meeting suggestions
// must not cross long breaks, even if both periods are free.
export function meetingRanges(ranges: AvailabilityRange[], periods: AvailabilityPeriod[], minimum = 0) {
  const byNo = new Map(periods.map(p => [p.periodNo, p]));
  const blocks: AvailabilityRange[] = [];
  for (const range of ranges) {
    let first = range.startPeriod;
    for (let n = first + 1; n <= range.endPeriod; n++) {
      const prev = byNo.get(n - 1);
      const next = byNo.get(n);
      if (!prev || !next) continue;
      if (minutesOfDay(next.startTime) - minutesOfDay(prev.endTime) > 20) {
        blocks.push({ startPeriod: first, endPeriod: n - 1 });
        first = n;
      }
    }
    blocks.push({ startPeriod: first, endPeriod: range.endPeriod });
  }
  return addRangeTimes(blocks, periods)
    .filter(r => r.durationMinutes >= minimum)
    .map(r => ({ ...r, timeBasis: "net" as const, netMinutes: r.durationMinutes,
      elapsedMinutes: minutesOfDay(r.endTime) - minutesOfDay(r.startTime) }));
}

// Keep the teaching day stable across device time zones.
export function teachingDay(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

export function compatibleRanges<T extends AvailabilityRange>(
  day: { ranges: T[]; meetingRanges?: T[] }, periods: AvailabilityPeriod[], minimum: number,
) {
  if (day.meetingRanges !== undefined) {
    if (!Array.isArray(day.meetingRanges)) throw new Error("课表时段格式异常，请刷新页面。");
    return day.meetingRanges;
  }
  return meetingRanges(day.ranges, periods, minimum);
}
