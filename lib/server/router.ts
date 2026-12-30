import { closeVisit, confirmCash, confirmShare, emailReceipt, guestsLeft, guestState, loadReceipt, reopenBill, requestCash, requestSharePayment, splitBill } from "./billing";
import { arrivalLink, assignTable, bookingExtras, checkIn, checkNoShow, closeTable, reopenTable } from "./arrivals";
import { AppError, type Context } from "./context";
import { enabledFeatures, isOn, requireFeature } from "./features";
import { currentGame, currentQuiz, playGame, playQuiz } from "./games";
import { createInvite, joinVisit, requestService, requireGuest, saveReview, startVisit } from "./guests";
import { API_BODY_LIMIT, failure, guardMutation, json, readBody } from "./http";
import { email, type Input } from "./input";
import { limitReads } from "./limits";
import { menuResponse, updateDish } from "./menu";
import { operationsState } from "./operations";
import { placeOrder, setOrderStatus, setStationReady } from "./orders";
import { answerJoin, joinByInvite, joinStatus, makeHost, sendCodeAtTable, staffAnswerJoin, stopJoining, takeSeat } from "./party";
import { checkPayment, markReviewed, openCheckout, staffReconcile, verifyCheckout } from "./payments";
import { finishPhoneCheck } from "./phone";
import { guestPreorder, reviewPreorder, savePreorder } from "./preorders";
import { adminConfig, adminList, adminSave, adminStatus, cancelReservation, createReservation, getReservation, moveReservation, reservationSlots } from "./reservations";
import { acknowledgeRequest, memberIssues, reportIssue, updateIssue } from "./service";
import { kitchenState, requireAccess, requireOwner, requireStaff, resolveRequest, signedInStaff, signIn, signOut, type StaffMember, staffState } from "./staff";
import { changeTableCode, tableCodes } from "./tables";
import { addMember, removeMember, replaceMemberKey, teamState } from "./team";
import { joinWaitlist, leaveWaitlist, offerTable, rejoinWaitlist, updateParty, waitlistStatus } from "./waitlist";
import { EXTRA_REQUESTS, type Feature } from "../shared/operations";
import type { StaffState } from "../shared/types";

type Read = (ctx: Context) => Promise<unknown>;
type Change = (ctx: Context, input: Input) => Promise<unknown>;
type StaffRead = (ctx: Context, staff: StaffMember) => Promise<unknown>;
type StaffChange = (ctx: Context, actor: string, input: Input) => Promise<unknown>;

/** Wraps an action so it exists only while its feature is switched on. */
const when =
  <A extends unknown[]>(feature: Feature, run: (ctx: Context, ...rest: A) => Promise<unknown>) =>
  async (ctx: Context, ...rest: A) => {
    requireFeature(ctx, feature);
    return run(ctx, ...rest);
  };

const reads: Record<string, Read> = {
  menu: menuResponse,
  state: async (ctx) => {
    const state = await guestState(ctx);
    return isOn(ctx, "service") ? { ...state, issues: await memberIssues(ctx, (await requireGuest(ctx)).memberId) } : state;
  },
  game: currentGame,
  quiz: currentQuiz,
};
const wholeDesk = async (ctx: Context) => ({
  ...(await staffState(ctx)),
  tableCodes: await tableCodes(ctx),
  operations: await operationsState(ctx),
});
const staffReads: Record<string, StaffRead> = {
  staff: async (ctx, { name, role }): Promise<StaffState> => ({
    me: { name, role },
    ...(await (role === "kitchen" ? kitchenState(ctx) : wholeDesk(ctx))),
  }),
  menuSettings: menuResponse,
  team: async (ctx, staff) => {
    requireOwner(staff);
    return teamState(ctx);
  },
};
const changes: Record<string, Change> = {
  session: async (ctx, input) => (isOn(ctx, "sharedtable") ? takeSeat(ctx, input, await signedInStaff(ctx)) : startVisit(ctx, input)),
  joinSession: async (ctx, input) => (isOn(ctx, "sharedtable") ? joinByInvite(ctx, input, await signedInStaff(ctx)) : joinVisit(ctx, input)),
  phoneCode: when("sharedtable", sendCodeAtTable),
  phoneVerify: when("sharedtable", finishPhoneCheck),
  joinStatus: when("sharedtable", joinStatus),
  joinStop: when("sharedtable", stopJoining),
  joinAnswer: when("sharedtable", answerJoin),
  invite: createInvite,
  order: placeOrder,
  request: (ctx, input) => requestService(ctx, input, isOn(ctx, "service") ? EXTRA_REQUESTS : []),
  issueReport: when("service", reportIssue),
  payment: requestCash,
  splitBill,
  sharePayment: requestSharePayment,
  razorpayOrder: (ctx, input) => openCheckout(ctx, input, false),
  shareRazorpayOrder: (ctx, input) => openCheckout(ctx, input, true),
  razorpayVerify: (ctx, input) => verifyCheckout(ctx, input, false),
  shareRazorpayVerify: (ctx, input) => verifyCheckout(ctx, input, true),
  checkPayment,
  emailReceipt: (ctx, input) => emailReceipt(ctx, email(input, "email", true)),
  review: saveReview,
  game: playGame,
  quiz: playQuiz,
  reservationSlots: async (ctx, input) => ({ ...(await reservationSlots(ctx, input)), features: enabledFeatures(ctx) }),
  reservationCreate: (ctx, input) => createReservation(ctx, input, bookingExtras(ctx, input)),
  reservationGet: getReservation,
  reservationMove: moveReservation,
  reservationCancel: cancelReservation,
  arrivalLink: when("arrival", arrivalLink),
  checkIn: when("arrival", checkIn),
  waitlistJoin: when("waitlist", joinWaitlist),
  waitlistStatus: when("waitlist", waitlistStatus),
  waitlistLeave: when("waitlist", leaveWaitlist),
  waitlistRejoin: when("waitlist", rejoinWaitlist),
  preorderGet: when("preorders", guestPreorder),
  preorderSave: when("preorders", savePreorder),
};
const staffChanges: Record<string, StaffChange> = {
  menuUpdate: updateDish,
  orderStatus: setOrderStatus,
  stationReady: setStationReady,
  resolveRequest,
  settle: confirmCash,
  settleShare: confirmShare,
  reconcilePayment: staffReconcile,
  paymentReviewed: markReviewed,
  resetTable: closeVisit,
  tableCodeChange: changeTableCode,
  reservationAdminConfig: (ctx) => adminConfig(ctx),
  reservationAdminSave: adminSave,
  reservationAdminList: (ctx, _actor, input) => adminList(ctx, input),
  reservationAdminStatus: (ctx, actor, input) => adminStatus(ctx, actor, input, checkNoShow(ctx)),
  bookingTable: when("arrival", assignTable),
  tableClose: when("arrival", closeTable),
  tableReopen: when("arrival", reopenTable),
  waitlistOffer: when("waitlist", offerTable),
  waitlistUpdate: when("waitlist", updateParty),
  preorderReview: when("preorders", reviewPreorder),
  acknowledgeRequest: when("service", acknowledgeRequest),
  issueUpdate: when("service", updateIssue),
  joinReview: when("sharedtable", staffAnswerJoin),
  hostChange: when("sharedtable", makeHost),
  guestsLeft: when("sharedtable", guestsLeft),
  billReopen: when("sharedtable", reopenBill),
};

/** Only for the main key, so one member of the team cannot sign in as another. */
const ownerChanges: Record<string, StaffChange> = {
  teamAdd: addMember,
  teamKey: replaceMemberKey,
  teamRemove: removeMember,
};

export const staffActions = { reads: Object.keys(staffReads), changes: Object.keys({ ...staffChanges, ...ownerChanges }) };

const unknown = () => new AppError(404, "unknown_action", "That action is not available.");
const has = <T>(table: Record<string, T>, key: string) => (Object.hasOwn(table, key) ? table[key] : undefined);

export async function handleRead(request: Request, ctx: Context) {
  try {
    limitReads(ctx, `ip:${ctx.network}`, 3000);
    const action = new URL(request.url).searchParams.get("action") ?? "";
    if (action === "receipt") {
      const guest = await requireGuest(ctx);
      return new Response(await loadReceipt(ctx, guest), {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="orchid-table-${guest.visit.table_number}-receipt.txt"`,
          "Cache-Control": "no-store",
          "X-Request-Id": ctx.requestId,
        },
      });
    }
    const staffRead = has(staffReads, action);
    if (staffRead) {
      const staff = await requireStaff(ctx);
      requireAccess(staff, action);
      return json(ctx, await staffRead(ctx, staff));
    }
    const read = has(reads, action);
    if (!read) throw unknown();
    return json(ctx, await read(ctx));
  } catch (error) {
    return failure(ctx, error);
  }
}

export async function handleChange(request: Request, ctx: Context) {
  try {
    limitReads(ctx, `ip:${ctx.network}`, 3000);
    await guardMutation(request, ctx);
    let input: Input;
    try {
      input = JSON.parse(await readBody(request, API_BODY_LIMIT)) as Input;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(400, "invalid_input", "That request is not valid.");
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "invalid_input", "That request is not valid.");
    const action = typeof input.action === "string" ? input.action : "";
    if (action === "staffLogin" || action === "staffLogout") {
      const result = action === "staffLogin" ? await signIn(ctx, input) : await signOut(ctx);
      return json(ctx, result.body, { headers: result.cookies.map((cookie): [string, string] => ["Set-Cookie", cookie]) });
    }
    const ownerChange = has(ownerChanges, action);
    const staffChange = ownerChange ?? has(staffChanges, action);
    if (staffChange) {
      const staff = await requireStaff(ctx);
      requireAccess(staff, action, input);
      if (ownerChange) requireOwner(staff);
      return json(ctx, await staffChange(ctx, staff.actor, input));
    }
    const change = has(changes, action);
    if (!change) throw unknown();
    return json(ctx, await change(ctx, input));
  } catch (error) {
    return failure(ctx, error);
  }
}
