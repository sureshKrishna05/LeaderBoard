import { RedeemInviteClient } from "./redeem-client";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ token: string }>;
}

/**
 * Explicit user-confirmation page for redeeming a single-use judge invitation (F-15).
 * GET never consumes the token, so messaging link previews cannot burn invites.
 */
export default async function InvitePage({ params }: Props) {
  const { token } = await params;
  return <RedeemInviteClient inviteToken={token} />;
}
