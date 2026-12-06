"use client";

import EntityWorkspace from "@/components/EntityWorkspace";

export default function ContactsPage() {
  return (
    <EntityWorkspace
      config={{
        title: "Contacts",
        singular: "Contact",
        endpoint: "/contacts",
        listKeys: ["contacts", "items"],
        displayKeys: ["firstName", "lastName", "email", "phone", "title"],
        fields: [
          { key: "firstName", label: "First name", required: true },
          { key: "lastName", label: "Last name", required: true },
          { key: "email", label: "Email", type: "email" },
          { key: "phone", label: "Phone" },
          { key: "title", label: "Job title" },
          { key: "ownerId", label: "Owner user ID" }
        ]
      }}
    />
  );
}
