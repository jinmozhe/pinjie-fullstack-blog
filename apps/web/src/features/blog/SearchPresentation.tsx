import type { PublicPostNeighbor, PublicTaxonomyCount, SiteProfileRead } from "@pinjie/api-client";
import type { Metadata } from "next";
import { publicOrigin } from "@/lib/public-origin";
import { ReadingLink } from "./ReadingLink";
import { serializeJsonLd } from "./urls";

export function sharing(
  site: SiteProfileRead,
  title: string,
  description: string,
  url: string,
  picture?: string | null,
) {
  const image = new URL(picture || site.logo_url || "/images/brand-logo.png", publicOrigin()).href;
  return {
    openGraph: {
      title,
      description,
      url,
      type: "website",
      siteName: site.name,
      locale: "zh_CN",
      images: [{ url: image }],
    },
    twitter: { card: picture ? "summary_large_image" : "summary", title, description, images: [image] },
  } satisfies Metadata;
}

export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}

export function SiteGraph({ site }: { site: SiteProfileRead }) {
  const url = publicOrigin().href;
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "WebSite",
            "@id": `${url}#website`,
            name: site.name,
            url,
            description: site.description,
            inLanguage: "zh-CN",
          },
          {
            "@type": "Blog",
            "@id": `${url}#blog`,
            name: site.name,
            url,
            inLanguage: "zh-CN",
            isPartOf: { "@id": `${url}#website` },
          },
        ],
      }}
    />
  );
}

export function CollectionGraph({
  name,
  path,
  posts,
}: {
  name: string;
  path: string;
  posts: PublicPostNeighbor[];
}) {
  const origin = publicOrigin();
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name,
        url: new URL(path, origin).href,
        inLanguage: "zh-CN",
        isPartOf: { "@id": `${origin.href}#website` },
        mainEntity: {
          "@type": "ItemList",
          itemListElement: posts.map((post, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: post.title,
            url: new URL(`/posts/${post.slug}`, origin).href,
          })),
        },
      }}
    />
  );
}

export function OrderedReading({ posts, current }: { posts: PublicPostNeighbor[]; current?: string }) {
  return (
    <ol className="list-decimal pl-6 text-[var(--text-sub)]">
      {posts.map((post) => (
        <li key={post.slug}>
          <ReadingLink
            href={`/posts/${post.slug}`}
            aria-current={current === post.slug ? "page" : undefined}
            className="inline-flex min-h-11 items-center py-2 font-medium text-[var(--brand)] [overflow-wrap:anywhere] hover:underline aria-[current=page]:font-bold"
          >
            {post.title}
          </ReadingLink>
        </li>
      ))}
    </ol>
  );
}

export function TopicIntro({ topic }: { topic: PublicTaxonomyCount }) {
  const { seo } = topic;
  if (!seo) return null;
  return (
    <>
      {seo.introduction && (
        <p className="my-4 max-w-[720px] whitespace-pre-line leading-relaxed text-[var(--text-sub)] [overflow-wrap:anywhere]">
          {seo.introduction}
        </p>
      )}
      {seo.series ? (
        <ReadingLink
          className="inline-flex min-h-11 items-center font-bold text-[var(--brand)] hover:underline"
          href={`/series/${topic.slug}`}
        >
          按专题顺序阅读 · {seo.selections?.length} 篇
        </ReadingLink>
      ) : (
        Boolean(seo.selections?.length) && (
          <section className="my-6">
            <h2 className="font-serif text-section font-bold">精选文章</h2>
            <OrderedReading posts={seo.selections ?? []} />
          </section>
        )
      )}
    </>
  );
}
