import { redirect } from 'next/navigation';
// ...
export async function requireUser() {
  const sess = await getUserSession();
  if (!sess.userId) {
    redirect('/login');
  }
  // ...
}