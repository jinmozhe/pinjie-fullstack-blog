import type { PublicPostNeighbor, SiteProfileRead } from "@pinjie/api-client";
import type { Metadata } from "next";
import { publicOrigin } from "@/lib/public-origin";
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
