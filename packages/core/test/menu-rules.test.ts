import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getAppointmentMenuActions,
  type AppointmentStatus,
  type MenuActionId,
} from "../dist/index.js";

const NOW = 1_750_000_000_000;

function enabledMap(status: AppointmentStatus, startsAtMs: number): Record<MenuActionId, boolean> {
  const actions = getAppointmentMenuActions({ status, startsAtMs }, NOW);
  return Object.fromEntries(actions.map((a) => [a.id, a.enabled])) as Record<MenuActionId, boolean>;
}

describe("appointment menu rules matrix (5 statuses x past / exact now / future)", () => {
  const matrix: Array<{
    status: AppointmentStatus;
    time: "past" | "now" | "future";
    expected: Record<MenuActionId, boolean>;
  }> = [
    // awaiting_confirmation
    {
      status: "awaiting_confirmation",
      time: "past",
      expected: { confirm: false, reschedule: true, cancel: true, complete: true, no_show: true },
    },
    {
      status: "awaiting_confirmation",
      time: "now",
      expected: { confirm: false, reschedule: true, cancel: true, complete: true, no_show: true },
    },
    {
      status: "awaiting_confirmation",
      time: "future",
      expected: { confirm: true, reschedule: true, cancel: true, complete: false, no_show: false },
    },
    // confirmed
    {
      status: "confirmed",
      time: "past",
      expected: { confirm: false, reschedule: true, cancel: true, complete: true, no_show: true },
    },
    {
      status: "confirmed",
      time: "now",
      expected: { confirm: false, reschedule: true, cancel: true, complete: true, no_show: true },
    },
    {
      status: "confirmed",
      time: "future",
      expected: { confirm: false, reschedule: true, cancel: true, complete: false, no_show: false },
    },
    // cancelled
    {
      status: "cancelled",
      time: "past",
      expected: { confirm: false, reschedule: false, cancel: false, complete: false, no_show: false },
    },
    {
      status: "cancelled",
      time: "now",
      expected: { confirm: false, reschedule: false, cancel: false, complete: false, no_show: false },
    },
    {
      status: "cancelled",
      time: "future",
      expected: { confirm: false, reschedule: false, cancel: false, complete: false, no_show: false },
    },
    // completed
    {
      status: "completed",
      time: "past",
      expected: { confirm: false, reschedule: false, cancel: false, complete: false, no_show: false },
    },
    {
      status: "completed",
      time: "now",
      expected: { confirm: false, reschedule: false, cancel: false, complete: false, no_show: false },
    },
    {
      status: "completed",
      time: "future",
      expected: { confirm: false, reschedule: false, cancel: false, complete: false, no_show: false },
    },
    // no_show
    {
      status: "no_show",
      time: "past",
      expected: { confirm: false, reschedule: true, cancel: true, complete: false, no_show: false },
    },
    {
      status: "no_show",
      time: "now",
      expected: { confirm: false, reschedule: true, cancel: true, complete: false, no_show: false },
    },
    {
      status: "no_show",
      time: "future",
      expected: { confirm: false, reschedule: true, cancel: true, complete: false, no_show: false },
    },
  ];

  for (const row of matrix) {
    it(`${row.status} @ ${row.time}`, () => {
      const startsAtMs = row.time === "past" ? NOW - 60_000 : row.time === "now" ? NOW : NOW + 60_000;
      assert.deepEqual(enabledMap(row.status, startsAtMs), row.expected);
    });
  }
});
