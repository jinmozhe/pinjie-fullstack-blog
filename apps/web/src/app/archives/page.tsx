import { Archives, archiveMetadata, type ReadingSearchParams } from "@/features/blog";

type Props = { searchParams: Promise<ReadingSearchParams> };
export async function generateMetadata({ searchParams }: Props) {
  return archiveMetadata(await searchParams);
}

export default async function Page({ searchParams }: Props) {
  return <Archives params={await searchParams} />;
}
