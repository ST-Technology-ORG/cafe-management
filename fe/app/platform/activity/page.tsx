import { PageHeader } from '@/components/operations/ui';
import ActivityList from '@/components/platform/ActivityList';

export default function PlatformActivityPage() {
    return (
        <>
            <PageHeader title="Activity" description="What platform admins changed. Nobody can edit or delete it here." />
            <div className="panel"><ActivityList /></div>
        </>
    );
}
