import { SongGenerator } from "../components/song-generator";

// Read DEMO_PASSCODE at request time so the passcode field follows the deployed env.
export const dynamic = "force-dynamic";

export default function Page() {
  return <SongGenerator passcodeRequired={Boolean(process.env.DEMO_PASSCODE?.trim())} />;
}
