import {
  TagsIndexReadingPage,
  tagsIndexMetadata,
  type ReadingSearchParams,
} from "@/features/blog";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<ReadingSearchParams> };

export async function generateMetadata({ searchParams }: Props) {
  return tagsIndexMetadata(await searchParams);
}

export default async function TagsPage({ searchParams }: Props) {
  return <TagsIndexReadingPage searchParams={await searchParams} />;
}
