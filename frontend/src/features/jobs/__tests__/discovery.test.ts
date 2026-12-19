import { describe, it, expect } from "vitest";
import { discoveryState } from "../model/discovery";
import { evidenceLabel } from "../model/jobs.types";

describe("stored catalog navigation", () => {
  it("validates sort, mode, page and filter values and drops private fields", () => {
    expect(discoveryState(new URLSearchParams("sort=salary&sponsorship=unknown&mode=anything&page=-1&resume=private"))).toEqual({
      mode:"explore", page:1, q:"", location:"", values:{},
    });
  });
  it("keeps Unicode, valid flags and bounded pagination", () => {
    expect(discoveryState(new URLSearchParams({
      q:"  Montréal   .NET  ", mode:"recommended", page:"3", sponsorship:"ambiguous",
      availability:"unavailable", sort:"published",
    }))).toEqual({ mode:"recommended",page:3,q:"Montréal .NET",location:"",values:{sponsorship:"ambiguous",sort:"published"} });
  });
  it("reports evidence outcomes without exposing rank numbers", () => {
    expect(evidenceLabel({
      id:"fictitious", job:{id:"fixture",title:"Fictional role",company:"Fictional"},
      match_score:101,
      match_breakdown:{requirement_evidence:[
        {term:"SQL",outcome:"supported",source:"confirmed_resume",method:"fixture"},
        {term:"Python",outcome:"planned",source:"confirmed_resume",method:"fixture"},
      ]},
    })).toBe("1 of 2 listed terms supported by resume wording");
  });
});

