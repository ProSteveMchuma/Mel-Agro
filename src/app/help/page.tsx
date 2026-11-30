import Header from "@/components/Header";
import Footer from "@/components/Footer";
import HelpCenterClient from "@/components/HelpCenterClient";
import { getLiveCmsPage } from "@/lib/cms-pages-server";
import { helpBlocksToFlat, type HelpBlocksPage } from "@/lib/cms-blocks";

export default async function HelpCenterPage() {
  const { content } = await getLiveCmsPage("help");
  const page = helpBlocksToFlat((content as HelpBlocksPage).blocks);
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: page.categories.flatMap((category) =>
      category.faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: { "@type": "Answer", text: faq.answer },
      })),
    ),
  };

  return (
    <div className="min-h-screen flex flex-col bg-gray-50 font-sans">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd).replace(/</g, "\\u003c") }} />
      <Header />
      <main className="flex-grow py-12 px-4">
        <HelpCenterClient content={page} />
      </main>
      <Footer />
    </div>
  );
}
