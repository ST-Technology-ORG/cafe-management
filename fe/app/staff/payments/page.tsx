import { redirect } from 'next/navigation';

/** Payments are taken on the tables screen; this keeps old links and bookmarks working. */
export default function PaymentsPage() {
    redirect('/staff/orders?view=tables');
}
