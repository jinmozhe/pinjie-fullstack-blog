import type {
  BlogBatchResult, BlogCoverAiOptionsRead, CoverGenerateInput, CoverGenerateResult, CoverGenerationStatus,
  ListPostsApiV1AdminBlogPostsGetData, MarkdownPreview, MarkdownPreviewInput,
  ListPagesApiV1AdminBlogPagesGetData, PageChange, PageCreate, PageUpdate, PageRead,
  PageSummary, PagePreview, PagePreviewInput, PageResultPageSummary,
  PageResultPostSummary, PageResultTaxonomyRead, PostBatch, PostCreate, PostRead,
  PostSlugSuggestInput, PostStatusUpdate, PostTypeUpdate, PostUpdate, SlugSuggestion, TagFeaturedUpdate,
  TaxonomyCreate, TaxonomyDelete, TaxonomyImpact, TaxonomyRead, TaxonomySlugSuggestInput,
  TaxonomySortUpdate, TaxonomyUpdate,
} from "@pinjie/api-client";

import { apiRequest, jsonBody } from "./http";

export type TaxonomyKind = "categories" | "tags";
export type PostFilters = NonNullable<ListPostsApiV1AdminBlogPostsGetData["query"]>;
const root = "/api/v1/admin/blog";

export type PageFilters = NonNullable<ListPagesApiV1AdminBlogPagesGetData["query"]>;
export const pageApi = {
  list: (filters: PageFilters) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value != null && value !== "") query.set(key, String(value));
    }
    return apiRequest<PageResultPageSummary>(`${root}/pages?${query}`);
  },
  read: (id: string) => apiRequest<PageRead>(`${root}/pages/${encodeURIComponent(id)}`),
  create: (input: PageCreate) => apiRequest<PageRead>(`${root}/pages`, { method: "POST", body: jsonBody(input) }),
  update: (id: string, input: PageUpdate) => apiRequest<PageRead>(`${root}/pages/${id}`, { method: "PUT", body: jsonBody(input) }),
  status: (id: string, input: PostStatusUpdate) => apiRequest<PageSummary>(`${root}/pages/${id}/status`, { method: "PATCH", body: jsonBody(input) }),
  lifecycle: (action: "delete" | "restore", input: PageChange) => apiRequest<BlogBatchResult>(`${root}/pages/${action}-batch`, { method: "POST", body: jsonBody(input) }),
  preview: (input: PagePreviewInput) => apiRequest<PagePreview>(`${root}/pages/preview`, { method: "POST", body: jsonBody(input) }),
};

export const blogApi = {
  posts: (filters: PostFilters) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
    }
    return apiRequest<PageResultPostSummary>(`${root}/posts?${query}`);
  },
  post: (id: string) => apiRequest<PostRead>(`${root}/posts/${id}`),
  createPost: (input: PostCreate) => apiRequest<PostRead>(`${root}/posts`, { method: "POST", body: jsonBody(input) }),
  updatePost: (id: string, input: PostUpdate) => apiRequest<PostRead>(`${root}/posts/${id}`, { method: "PUT", body: jsonBody(input) }),
  updateStatus: (id: string, input: PostStatusUpdate) => apiRequest<PostRead>(`${root}/posts/${id}/status`, { method: "PATCH", body: jsonBody(input) }),
  updatePostType: (id: string, input: PostTypeUpdate) => apiRequest<PostRead>(`${root}/posts/${id}/type`, { method: "PATCH", body: jsonBody(input) }),
  lifecycle: (action: "delete" | "restore", input: PostBatch) => apiRequest<BlogBatchResult>(`${root}/posts/${action}-batch`, { method: "POST", body: jsonBody(input) }),
  preview: (input: MarkdownPreviewInput) => apiRequest<MarkdownPreview>(`${root}/preview`, { method: "POST", body: jsonBody(input) }),
  suggestPostSlug: (input: PostSlugSuggestInput) => apiRequest<SlugSuggestion>(`${root}/posts/slug-suggest`, { method: "POST", body: jsonBody(input) }),
  suggestTaxonomySlug: (kind: TaxonomyKind, input: TaxonomySlugSuggestInput) => apiRequest<SlugSuggestion>(`${root}/${kind}/slug-suggest`, { method: "POST", body: jsonBody(input) }),
  taxonomy: (kind: TaxonomyKind, page = 1, pageSize = 20, options?: { is_featured?: boolean }) => {
    const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (kind === "tags" && options?.is_featured !== undefined) {
      query.set("is_featured", String(options.is_featured));
    }
    return apiRequest<PageResultTaxonomyRead>(`${root}/${kind}?${query}`);
  },
  createTaxonomy: (kind: TaxonomyKind, input: TaxonomyCreate) => apiRequest<TaxonomyRead>(`${root}/${kind}`, { method: "POST", body: jsonBody(input) }),
  updateTaxonomy: (kind: TaxonomyKind, id: string, input: TaxonomyUpdate) => apiRequest<TaxonomyRead>(`${root}/${kind}/${id}`, { method: "PUT", body: jsonBody(input) }),
  updateTaxonomySort: (kind: TaxonomyKind, id: string, input: TaxonomySortUpdate) => apiRequest<TaxonomyRead>(`${root}/${kind}/${id}/sort`, { method: "PATCH", body: jsonBody(input) }),
  updateTagFeatured: (id: string, input: TagFeaturedUpdate) => apiRequest<TaxonomyRead>(`${root}/tags/${id}/featured`, { method: "PATCH", body: jsonBody(input) }),
  deleteImpact: (kind: TaxonomyKind, targetIds: string[]) => apiRequest<TaxonomyImpact>(`${root}/${kind}/delete-impact`, { method: "POST", body: jsonBody({ target_ids: targetIds }) }),
  deleteTaxonomy: (kind: TaxonomyKind, input: TaxonomyDelete) => apiRequest<BlogBatchResult>(`${root}/${kind}/delete-batch`, { method: "POST", body: jsonBody(input) }),
  coverAiOptions: () => apiRequest<BlogCoverAiOptionsRead>(`${root}/cover/ai-options`),
  generateCover: (input: CoverGenerateInput) => apiRequest<CoverGenerateResult>(`${root}/cover/generate`, { method: "POST", body: jsonBody(input) }),
  coverGeneration: (operationId: string) =>
    apiRequest<CoverGenerationStatus>(`${root}/cover/generations/${encodeURIComponent(operationId)}`),
};
