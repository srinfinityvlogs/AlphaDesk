import { getNews } from "@/lib/news-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { NewsView } from "@/components/news/NewsView";

export const dynamic = "force-dynamic";
export const metadata = { title: "News" };

export default async function NewsPage() {
  const payload = await getNews();
  return (
    <>
      <PageHeader
        eyebrow="News & Data · RSS wires"
        title="Headlines that move the tape"
        description="Official releases and market wires in one feed, tagged with the stocks they mention. Headlines link out to the source; nothing is republished."
      />
      <NewsView payload={payload} />
    </>
  );
}
