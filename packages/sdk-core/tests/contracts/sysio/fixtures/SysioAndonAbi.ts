import { ABI } from "@wireio/sdk-core"

/**
 * Exact checked-in Andon ABI from Sysio #896 merge c8bb04a9ea4ffbbd02db011e06c39b690abb85d7: the custody cord
 * (Sysio #662) and the account-creation cord (`pullacct`, `clearacct`, `acctcord`).
 */
export const SysioAndonAbi = ABI.from(`{
    "____comment": "This file was generated with sysio-abigen. DO NOT EDIT ",
    "version": "sysio::abi/1.2",
    "types": [],
    "structs": [
        {
            "name": "account_cord_state",
            "base": "cord_state",
            "fields": [
                {
                    "name": "clears",
                    "type": "uint64"
                }
            ]
        },
        {
            "name": "clear",
            "base": "",
            "fields": [
                {
                    "name": "note",
                    "type": "string"
                }
            ]
        },
        {
            "name": "clearacct",
            "base": "",
            "fields": [
                {
                    "name": "note",
                    "type": "string"
                }
            ]
        },
        {
            "name": "cord_state",
            "base": "",
            "fields": [
                {
                    "name": "pulled",
                    "type": "bool"
                },
                {
                    "name": "when",
                    "type": "time_point"
                },
                {
                    "name": "reason",
                    "type": "string"
                }
            ]
        },
        {
            "name": "pull",
            "base": "",
            "fields": [
                {
                    "name": "reason",
                    "type": "string"
                }
            ]
        },
        {
            "name": "pullacct",
            "base": "",
            "fields": [
                {
                    "name": "reason",
                    "type": "string"
                }
            ]
        }
    ],
    "actions": [
        {
            "name": "clear",
            "type": "clear",
            "ricardian_contract": ""
        },
        {
            "name": "clearacct",
            "type": "clearacct",
            "ricardian_contract": ""
        },
        {
            "name": "pull",
            "type": "pull",
            "ricardian_contract": ""
        },
        {
            "name": "pullacct",
            "type": "pullacct",
            "ricardian_contract": ""
        }
    ],
    "tables": [
        {
            "name": "acctcord",
            "type": "account_cord_state",
            "index_type": "i64",
            "key_names": ["name"],
            "key_types": ["name"],
            "table_id": 375
        },
        {
            "name": "cord",
            "type": "cord_state",
            "index_type": "i64",
            "key_names": ["name"],
            "key_types": ["name"],
            "table_id": 28648
        }
    ],
    "ricardian_clauses": [],
    "variants": [],
    "action_results": []
}`)
