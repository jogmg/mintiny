import { redirect } from 'next/navigation';

/** Legacy links keep working, but wallet connect now opens as a dialog. */
export default function ConnectPage() {
  redirect('/?connect=1');
}
