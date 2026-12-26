import { NextRequest, NextResponse } from "next/server";
import { priceApprovedMeals } from "@/lib/pricing/priceApproved";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Prices approved-but-unpriced meals, up to MEALS_PER_REQUEST at a time
 * (oldest first) so a large backlog can't run into the 60-second limit;
 * the response says how many remain, and pressing the button again
 * continues. This is the only user-facing trigger for real pricing-API
 * spend, so it requires an explicit `{"confirm": true}` body rather than
 * firing on a bare POST — a small guard against accidental/automated hits
 * given this costs real money.
 */
const MEALS_PER_REQUEST = 15;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  if (body?.confirm !== true) {
    return NextResponse.json(
      { error: "POST { confirm: true } to price your approved queue. This spends real API credits." },
      { status: 400 }
    );
  }

  try {
    const result = await priceApprovedMeals({ maxMeals: MEALS_PER_REQUEST });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
