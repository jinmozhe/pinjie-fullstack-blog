import { Series, seriesMetadata } from "@/features/blog";

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props) {
  return seriesMetadata((await params).slug);
}

export default async function Page({ params }: Props) {
  return <Series slug={(await params).slug} />;
}
