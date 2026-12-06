"use client";

import EntityWorkspace from "@/components/EntityWorkspace";

export default function CompaniesPage() {
  return (
    <EntityWorkspace
      config={{
        title: "Companies",
        singular: "Company",
        endpoint: "/companies",
        listKeys: ["companies", "items"],
        displayKeys: ["name", "website", "industry", "phone", "ownerId"],
        fields: [
          { key: "name", label: "Company name", required: true },
          { key: "website", label: "Website" },
          { key: "industry", label: "Industry" },
          { key: "phone", label: "Phone" },
          { key: "ownerId", label: "Owner user ID" }
        ]
      }}
    />
  );
}
