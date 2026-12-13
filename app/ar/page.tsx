import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArLab } from "@/components/ar/ArLab";
import { ADMIN_PLAYER_ID } from "@/lib/config";
import { PLAYER_COOKIE } from "@/lib/me";

export const metadata = { title: "AR", robots: { index: false } };

// A private AR test bench for puck_control only. Everyone else gets the 404 page.
export default function ArPage() {
  return (
    <Suspense fallback={null}>
      <Gate />
    </Suspense>
  );
}

async function Gate() {
  if ((await cookies()).get(PLAYER_COOKIE)?.value !== ADMIN_PLAYER_ID) notFound();
  return <ArLab />;
}
